# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Outbound URL Fetch (SSRF) | `server.ts` | 734 | Live marketplace URL resolver fetched any `http(s)://` URI from search results without checking for private IP ranges, loopback hosts, or cloud metadata addresses. | High | Fixed | Added `isSafePublicHttpsUrl` to require `https:` and reject `localhost`, private IPv4/IPv6 ranges, and link-local metadata endpoints (`169.254.*`), and enforced an explicit supplier-domain allowlist + `redirect: 'manual'` on `/api/marketplace/image`. |
| Unbounded Endpoint Usage | `server.ts` | 193, 287, 735 | AI diagnosis, TTS, and live marketplace routes lacked per-IP/user rate limiting after enabling guest preview access. | Medium | Fixed | Added `optionalAuth` ID token verification paired with a sliding-window `rateLimit` limiter (`20 req/min` on `/api/ai/diagnose`, `25 req/min` on `/api/ai/tts`, `10 req/min` on `/api/marketplace/live`, `60 req/min` on `/api/marketplace/image`). |
| Missing Security Response Headers | `server.ts` | 166 | Express did not explicitly attach `X-Content-Type-Options`, `Referrer-Policy`, or `Permissions-Policy` headers. | Low | Fixed | Added response security headers middleware (`nosniff`, `strict-origin-when-cross-origin`, `camera=(self), geolocation=(self)`) while preserving iframe preview compatibility. |
| Broad Storage Read & SVG Uploads | `storage.rules` | 12, 20 | Any signed-in user could read another farmer's private observation scan photos, and `image/*` rules allowed `image/svg+xml` uploads. | Medium | Fixed | Restricted `/users/{uid}/observations/{fileName}` reads strictly to `request.auth.uid == uid`, restricted `/listings/{uid}/{fileName}` reads to signed-in users, and constrained `isRasterImageUpload()` to `image/(jpeg|png|webp)` `<= 5MB`. |
| Boot-Time Auth Error & Unsynced Rules | `src/App.tsx`, `firestore.rules` | 432, 169 | Boot-time `signInAnonymously()` triggered recurring `400 ADMIN_ONLY_OPERATION` console failures; `firestore.rules` omitted `recommendedAction`, `imageUrl`, and `storagePath` bucket fields. | Medium | Fixed | Removed boot-time anonymous sign-in in favor of explicit Google Sign-In + offline-first browser buckets, and synchronized `firestore.rules` + `firebase-blueprint.json` with length-bounded Storage bucket fields and deployed via `DeployRules`. |
| Transitive Dependency Advisories | `package.json`, `bun.lock` | 22 | `bun audit` flagged moderate/high transitive advisories in build/gRPC sub-dependencies (`esbuild`, `protobufjs`, `body-parser`, `@grpc/grpc-js`). | Low | Needs Follow-Up | Build tooling (`esbuild`/`vite`) is dev/build-only and not exposed at runtime; review package upgrades during planned major SDK maintenance window. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts`, `.env.example` | `GEMINI_API_KEY` and optional `WEATHERAPI_KEY` are read solely from server-side `process.env`; no AI or weather keys are bundled into `dist/`. |
| Input Validation | `server.ts`, `src/components/Marketplace.tsx`, `src/components/farmer/FarmerFarmsView.tsx` | All AI payloads, marketplace listings, farm profiles, and soil readings are validated with strict `zod` schemas on both client and server. |
| Admin Access & Monitoring | `server.ts`, `firestore.rules` | `/api/monitoring` requires valid Firebase Auth Bearer ID token verification via `requireAuth`; `firestore.rules` uses global default-deny with role checks backed by `/users/{uid}`. |
| CSV Formula Neutralization | `src/lib/exportUtils.ts` | `escapeCsvCell` prefixes values starting with `=`, `+`, `-`, or `@` with a leading apostrophe before CSV quoting. |
| Safe Rendering | `src/App.tsx`, `src/components/*.tsx` | Zero `dangerouslySetInnerHTML`, `eval`, or unescaped HTML injection sinks; React text bindings neutralize XSS payloads. |

## PoC Verification

### 1. Outbound SSRF & Arbitrary Image Proxy Blocked
#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery (SSRF) |
| Impact | High |
| Affected File | `server.ts:694` |
| Test Scenario | `GET /api/marketplace/image?url=http://169.254.169.254/latest/meta-data/` and `GET /api/marketplace/image?url=https://evil.example.com/img.png` |

#### How It Was Fixed
Added `isSafePublicHttpsUrl()` requiring `https:` and rejecting private/loopback/metadata IP ranges, paired with `ALLOWED_SUPPLIER_IMAGE_HOSTS` allowlisting and `redirect: 'manual'` inside `/api/marketplace/image`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `GET /api/marketplace/image` at `server.ts:694` | Query param `url` extracted |
| 2 | `isSafePublicHttpsUrl(rawUrl)` validates protocol and IP (`server.ts:696`) | HTTP/metadata IP fails check -> returns `HTTP 400` before `fetch()` |
| 3 | For arbitrary HTTPS hosts, `ALLOWED_SUPPLIER_IMAGE_HOSTS.has(host)` (`server.ts:700`) | Unlisted host rejected -> returns `HTTP 403` before `fetch()` |
| 4 | Upstream 30x redirects inspected via `redirect: 'manual'` (`server.ts:713`) | Any redirect rejected -> returns `HTTP 403` (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Neither private metadata endpoints nor off-allowlist external hosts can be fetched or redirected through the image proxy.

---

### 2. Unauthenticated Access to Protected Telemetry Rejected
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Authentication Check |
| Impact | Medium |
| Affected File | `server.ts:178` |
| Test Scenario | `GET /api/monitoring` sent without `Authorization: Bearer <idToken>` header |

#### How It Was Fixed
Protected `/api/monitoring` with strict `requireAuth` middleware verifying Firebase ID tokens via `firebase-admin/auth`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `GET /api/monitoring` (`server.ts:178`) | Calls `requireAuth` (`server.ts:49`) |
| 2 | Checks `req.headers.authorization?.startsWith('Bearer ')` (`server.ts:51`) | Missing/invalid header rejected with `HTTP 401` |

#### Conclusion
**Fix Verified** - Unauthenticated callers cannot read server operational telemetry.

---

### 3. Malformed AI Scan Payloads Rejected Before Upstream Gemini Call
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Input Validation |
| Impact | Medium |
| Affected File | `server.ts:193` |
| Test Scenario | `POST /api/ai/diagnose` with empty `imageBase64` and disallowed `mimeType: "image/svg+xml"` |

#### How It Was Fixed
Enforced `diagnoseRequestSchema` (`zod`) validating base64 byte bounds (`100` to `3,500,000` chars) and restricting `mimeType` strictly to `image/jpeg`, `image/png`, or `image/webp`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `POST /api/ai/diagnose` (`server.ts:193`) | Passes `optionalAuth` and per-IP `rateLimit` |
| 2 | `diagnoseRequestSchema.safeParse(req.body)` runs (`server.ts:194`) | Invalid MIME or oversized/empty payload returns `HTTP 400` without calling Gemini |

#### Conclusion
**Fix Verified** - Invalid or oversized payloads are rejected cleanly at request validation before reaching `@google/genai`.
