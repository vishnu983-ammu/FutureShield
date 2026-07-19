# Digital Visiting Cards — Feature Removal

The Digital Cards / digital visiting card feature was removed from the FutureShield client app on 2026-07-19. **No live Firestore data was deleted** by this change. Administrators may manually clean up leftover documents and fields when convenient.

## Collections / subcollections

| Location | Notes |
|----------|--------|
| `managers/{id}/card_products/*` | Product catalog items shown on public cards |
| `advisors/{id}/card_products/*` | Same, per advisor |

## Manager document fields (`managers/{id}`)

- `feature_enabled`
- `digitalCardEnabled`
- `cardEnabled`
- `cardSlug`
- `cardBio`
- `cardBranch`
- `designation` (if only used for cards)
- `photoBase64` (if only used for cards)
- `whatsappNumber` (if only used for cards)

## Advisor document fields (`advisors/{id}`)

- `cardEnabled`
- `cardSlug`
- `cardBio`
- `cardBranch`
- `designation` (if only used for cards)
- `photoBase64` (if only used for cards)
- `whatsappNumber` (if only used for cards)

## Company settings (`company_settings/main`)

- `cardHeaderBannerBase64`
- `cardSocialFacebook`
- `cardSocialInstagram`
- `cardSocialLinkedin`
- `cardSocialTwitter`
- `cardSocialYoutube`

## Role permissions (`role_permissions/manager`)

- `digitalcard` — feature-flag key (safe to delete; client no longer reads it)

## Public page

- `card.html` — deleted from the repo; remove from hosting if deployed separately

## Manual cleanup (optional)

1. Export a backup before bulk deletes.
2. Delete `card_products` subcollections under affected managers/advisors.
3. Remove the fields listed above via Firebase Console or a one-off admin script.
4. Remove `digitalcard` from `role_permissions/manager` if present.
