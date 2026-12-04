        return {
          uid: typeof raw?.uid === 'string' && raw.uid ? raw.uid : currentUser.uid,
          displayName: safeDisplayName.slice(0, 100),
          email: typeof raw?.email === 'string' ? raw.email : currentUser.email || '',
          phone: typeof raw?.phone === 'string' ? raw.phone : typeof savedGuest.phone === 'string' ? savedGuest.phone : '',
          role: safeRole,
          organisationId: typeof raw?.organisationId === 'string' ? raw.organisationId : '',
          organisationName:
            typeof raw?.organisationName === 'string' ? raw.organisationName : '',
          district: safeDistrict,
          subCounty:
            typeof raw?.subCounty === 'string'
              ? raw.subCounty
              : typeof savedGuest.subCounty === 'string'
              ? savedGuest.subCounty
              : '',
          location:
            typeof raw?.location === 'string' && raw.location
              ? raw.location
              : `${safeDistrict}, Uganda`,
          preferredLanguage:
            raw?.preferredLanguage === 'Luganda' ||
            raw?.preferredLanguage === 'Runyankore' ||
            raw?.preferredLanguage === 'Swahili'
              ? raw.preferredLanguage
              : savedGuest.preferredLanguage === 'Luganda' ||
                savedGuest.preferredLanguage === 'Runyankore' ||
                savedGuest.preferredLanguage === 'Swahili'
              ? savedGuest.preferredLanguage
              : 'English',
          subscription: raw?.subscription === 'Premium' ? 'Premium' : 'Free',
          farmHealth: typeof raw?.farmHealth === 'number' ? raw.farmHealth : 90,
          credits: typeof raw?.credits === 'number' ? raw.credits : 10,
          status: raw?.status === 'suspended' ? 'suspended' : 'active',
          createdAt: raw?.createdAt ?? Timestamp.now(),
          updatedAt: raw?.updatedAt ?? Timestamp.now(),
        };
      };

      try {
        const snap = await getDoc(profileRef).catch((err) =>
          handleFirestoreError(err, OperationType.GET, `users/${currentUser.uid}`)
        );
        let activeProfile: UserProfile;
        if (!snap.exists()) {
          const newProfile = normalizeUserProfile(undefined, currentUser);
          await setDoc(profileRef, newProfile).catch((err) =>
            handleFirestoreError(err, OperationType.CREATE, `users/${currentUser.uid}`)
          );
          const guestOrgId = loadSavedGuestData().organisationId;
          const guestOrgName = loadSavedGuestData().organisationName;
          if (guestOrgId && newProfile.role === 'farmer') {
            await updateDoc(profileRef, {
              organisationId: guestOrgId,
              organisationName: guestOrgName || '',
              updatedAt: Timestamp.now(),