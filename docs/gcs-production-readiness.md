# WISMU — Google Cloud Storage Production Readiness (Phase 25E0)

This document defines the development/production storage separation and administrator setup required to run WISMU with private Google Cloud Storage (GCS) on a customer-controlled Cloud Run service.

## Environment Separation

| Mode | `STORAGE_PROVIDER` | Behavior | External GCP Access |
| --- | --- | --- | --- |
| Development (AI Studio sandbox / local) | `local` (default when unset) | Stores files under `./storage/uploads/` and resource snapshots under `./storage/resources/`. | **None.** Even if `GCS_BUCKET_NAME` is present, local mode never contacts external GCP/Firebase projects. |
| Production (controlled Cloud Run) | `gcs` | Uses `@google-cloud/storage` with Application Default Credentials (ADC). Fails closed (`HTTP 503`) on missing config, unavailable ADC, permission denied, or unavailable bucket. | Connects only to `GCS_BUCKET_NAME` in `GCS_PROJECT_ID`. |

### Required Environment Variables (Production Cloud Run)

- `STORAGE_PROVIDER=gcs`
- `GCS_BUCKET_NAME=wismu-learning-files-2026`
- `GCS_PROJECT_ID=stalwart-outlet-gtpdm`

### Explicitly Not Required (Do Not Use)

- `GCS_KEY_FILENAME` (removed from storage initialization)
- `GOOGLE_APPLICATION_CREDENTIALS`
- Downloadable service-account JSON keys

## Identity Separation

- **AI Studio managed sandbox runtime project:** `ais-europe-west2-8b24c0cd894b4` (`333564942394`)
- **AI Studio sandbox service account:** `ais-sandbox@ais-europe-west2-8b24c0cd894b4.iam.gserviceaccount.com`
  - Do **not** assume this service account is the production WISMU identity.
  - Do **not** grant it project-level `Owner` or `Editor` permissions on `stalwart-outlet-gtpdm`.
- **Production Cloud Run runtime service account:** Use a dedicated, least-privilege service account created inside `stalwart-outlet-gtpdm` (for example, `wismu-runtime@stalwart-outlet-gtpdm.iam.gserviceaccount.com`) attached to your production Cloud Run service.

## Administrator Actions on `stalwart-outlet-gtpdm`

Run these commands as an administrator of `stalwart-outlet-gtpdm`:

1. **Create the private bucket (`europe-west1`, Standard, Uniform Bucket-Level Access, Public Access Prevention):**

   ```bash
   gcloud storage buckets create gs://wismu-learning-files-2026 \
     --project=stalwart-outlet-gtpdm \
     --location=europe-west1 \
     --default-storage-class=STANDARD \
     --uniform-bucket-level-access \
     --public-access-prevention
   ```

2. **Grant least-privilege `roles/storage.objectUser` on the bucket only** to the production Cloud Run runtime service account:

   ```bash
   gcloud storage buckets add-iam-policy-binding gs://wismu-learning-files-2026 \
     --member="serviceAccount:PRODUCTION_CLOUD_RUN_SA@stalwart-outlet-gtpdm.iam.gserviceaccount.com" \
     --role="roles/storage.objectUser"
   ```

   > **Note on readiness checks:** WISMU's startup readiness check calls `bucket.getFiles({ maxResults: 1, autoPaginate: false })` (`storage.objects.list`), which is included in `roles/storage.objectUser`. It intentionally avoids `storage.buckets.get` so you do not need broader bucket-admin permissions.

3. **Verify bucket settings and IAM policy:**

   ```bash
   gcloud storage buckets describe gs://wismu-learning-files-2026 \
     --format="yaml(name,location,storage_class,uniform_bucket_level_access,public_access_prevention)"
   gcloud storage buckets get-iam-policy gs://wismu-learning-files-2026
   ```

4. **Attach environment variables to the production Cloud Run service:**
   - `STORAGE_PROVIDER=gcs`
   - `GCS_BUCKET_NAME=wismu-learning-files-2026`
   - `GCS_PROJECT_ID=stalwart-outlet-gtpdm`

## Security Guarantees

- **PostgreSQL remains the source of truth** for file metadata (`files` table), ownership (`owner_id`), project association (`project_id`), and visibility.
- All upload, list, download, signed-URL, and delete routes require Firebase authentication and enforce strict `owner_id` ownership checks.
- Buckets remain private (`uniform-bucket-level-access` + `public-access-prevention`).
- Errors returned to clients are sanitized (`STORAGE_CONFIG_ERROR`, `STORAGE_AUTH_UNAVAILABLE`, `STORAGE_ACCESS_DENIED`, `STORAGE_BUCKET_NOT_FOUND`, `STORAGE_UNAVAILABLE`).
- Production mode **never** silently falls back to local disk when GCS fails.
