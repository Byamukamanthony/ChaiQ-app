# ChaiQ AgriTech — Notion API integration

This document describes the Notion integration for ChaiQ. It intentionally contains no credentials, farmer personal data, or live data source identifiers.

## Architecture

- ChaiQ remains the farmer-facing application and Firebase/Firestore remains the source of truth.
- Notion is the extension-service coordination and curated agricultural-knowledge workspace.
- The browser calls authenticated ChaiQ API routes with the signed-in Firebase ID token.
- Server routes verify the Firebase token, read/write Firestore through the caller's token (so deployed Firestore Security Rules still apply), and call the Notion API with a server-only integration secret.
- Notion sync is best-effort. A Notion outage must not block a farmer's core ChaiQ save operation. Failed attempts are logged, and idempotent upserts avoid duplicate pages when a record is synced again; a durable background retry queue is not yet implemented.

## Server environment variables

Configure these in the Vercel project under Project → Settings → Environment Variables. Add them to Preview first, test, then add to Production when ready.

- `NOTION_API_KEY`: Internal integration secret from Notion. Server-only. Never prefix with `VITE_` or `NEXT_PUBLIC_`.
- `NOTION_CASES_DATA_SOURCE_ID`: Farmer Cases data source ID.
- `NOTION_FOLLOWUPS_DATA_SOURCE_ID`: Field Follow-ups data source ID.
- `NOTION_KNOWLEDGE_DATA_SOURCE_ID`: Agricultural Knowledge data source ID.

The data source IDs are configured as encrypted Vercel environment variables and are not committed to source control.

## Notion setup

1. Create a Notion internal integration in the Notion developer settings.
2. Give the integration read/write content capabilities required for the databases.
3. Open each ChaiQ database in Notion and add the integration through its Connections menu.
4. Copy the integration secret directly into Vercel's encrypted environment-variable form. Do not send it in chat, email, screenshots, GitHub issues or source files.
5. The three data source ID variables are already configured in Vercel for Preview and Production.
6. Add `NOTION_API_KEY` as an encrypted server-side variable, redeploy Preview and test before promoting to Production.

The ChatGPT Notion connector is not the same credential as the Notion API integration used by the ChaiQ server. This integration uses Notion API version 2026-03-11 and the data-sources endpoints.

## API routes

- `POST /api/notion/sync` — mirrors a case, follow-up or field visit to Notion.
- `POST /api/notion/pull` — lets an authorised extension officer pull the latest case status and notes into ChaiQ.
- `GET /api/notion/knowledge` — returns tea guidance that is marked `Tea` and `Verified`.

All routes require a valid Firebase ID token. The sync endpoint only reads records visible to the caller under Firestore rules. The pull endpoint requires an extension-officer, organisation-admin or super-admin role and enforces organisation matching.

## Data minimisation

- Do not send farmer names, phone numbers, email addresses or private crop photographs to Notion.
- Farmer and farm references are pseudonymised before being written to Notion.
- Phone numbers and email addresses are redacted from free-text notes where recognisable.
- Do not include names or other identifying details in extension notes intended for Notion.
- Use synthetic records for public demonstrations unless the farmer has explicitly consented to the use of their information.
- AI assessments are preliminary. They are not verified diagnoses or treatment instructions.
- Only knowledge rows marked Crop = Tea and Review Status = Verified are read into AI diagnosis context. A reviewer must check the source before changing a row to Verified.

## End-to-end test checklist

Use a dedicated synthetic demo account and a synthetic tea observation.

1. Sign in as a demo farmer whose Firestore profile and farm are configured.
2. Submit a test observation and confirm the observation is saved in Firestore.
3. Confirm a crop case/follow-up is created where the existing ChaiQ business rules require it.
4. Confirm a corresponding Notion record appears once, with pseudonymous farmer/farm references and no image or contact details.
5. Sign in as an extension officer in the same organisation.
6. Change a case status and add a non-identifying note in Notion.
7. Use **Refresh from Notion** in ChaiQ and confirm the authorised update appears.
8. Log a field visit and confirm the Notion follow-up database receives it.
9. Confirm an officer from another organisation receives a 403 response.
10. Mark a test knowledge row Verified only after a qualified reviewer checks a reliable source; confirm it appears in the verified view.

## Troubleshooting

- **401**: sign-in token is missing, expired or invalid. Sign in again.
- **403**: the caller cannot read the Firestore record, lacks the required role, or belongs to another organisation. Check the ChaiQ user profile and Firestore rules.
- **503**: a Notion server environment variable is missing, or the integration is not configured.
- **502**: Notion rejected the request or is temporarily unavailable. Check the Vercel function logs without exposing the integration secret.
- **No Notion record appears**: confirm the internal integration is connected to all three databases and that Preview has the correct environment variables.

## Release gate

Do not declare the Notion integration operational in Production until the CI type-check/build passes and the end-to-end test checklist succeeds against a Vercel Preview deployment. A successful Vercel status check alone does not prove that Notion authentication, Firestore permissions and bidirectional case updates work together.
