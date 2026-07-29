# 1. Project Overview

Project: CityU Metaverse Supporting Cantonese Learning  
Project code: 25CS068  
Student: TONG Wai Kit  
Supervisor: Prof LEUNG, Wing Ho Howard

This delivery contains the focused source files and assets for the Cantonese Learning Hub and Market3D integration. It adds a bilingual learning hub, a 3D wet-market Cantonese vocabulary room, pronunciation recording and evaluation, server-backed XP and Words Learned progress, leaderboard, league display, Millionaire Challenge quiz rewards, and Hub to Market3D to Hub navigation.

# 2. Included Components

- Cantonese Learning Hub page.
- Market3D frontend, CSS, bilingual text, vocabulary data, quiz data, and UI helpers.
- Required Market3D GLB models, textures, and Millionaire Challenge audio.
- Flask pronunciation backend for Whisper/PyCantonese evaluation.
- PHP progress API for server-backed XP, completed vocabulary, Words Learned, leaderboard, and quiz XP rewards.
- SQL migration for Market3D progress tables.
- Modified existing Metaverse pages needed for hub routing.

# 3. File Installation

Copy only the listed files into the existing CityU Metaverse project. Do not replace the whole Metaverse folder.

| Source in this package | Destination in CityU Metaverse | Status | Back up first |
| --- | --- | --- | --- |
| `backend/requirements.txt` | `<METAVERSE_ROOT>/requirements-market3d.txt` | NEW | No, unless it exists |
| `backend/Market3D/app.py` | `<METAVERSE_ROOT>/frontend/Market3D/app.py` | NEW | No, unless it exists |
| `backend/Market3D/config.py` | `<METAVERSE_ROOT>/frontend/Market3D/config.py` | NEW | No, unless it exists |
| `backend/Market3D/evaluator.py` | `<METAVERSE_ROOT>/frontend/Market3D/evaluator.py` | NEW | No, unless it exists |
| `backend/api/market3d_progress.php` | `<METAVERSE_ROOT>/api/market3d_progress.php` | NEW | No, unless it exists |
| `backend/sql/20260723_market3d_progress.sql` | `<METAVERSE_ROOT>/db/migrations/20260723_market3d_progress.sql` | NEW | No, unless it exists |
| `frontend/cantoneseLearningHub.html` | `<METAVERSE_ROOT>/frontend/cantoneseLearningHub.html` | NEW | No, unless it exists |
| `frontend/Market3D/*` | `<METAVERSE_ROOT>/frontend/Market3D/*` | NEW | No, unless files exist |
| `assets/Market3D/src/assets/Market/*` | `<METAVERSE_ROOT>/frontend/Market3D/src/assets/Market/*` | NEW | No, unless files exist |
| `assets/Market3D/src/sound/*` | `<METAVERSE_ROOT>/frontend/Market3D/src/sound/*` | NEW | No, unless files exist |
| `modified_metaverse_files/frontend/main.html` | `<METAVERSE_ROOT>/frontend/main.html` | MODIFIED | Yes |
| `modified_metaverse_files/frontend/cantoneseLearning.html` | `<METAVERSE_ROOT>/frontend/cantoneseLearning.html` | MODIFIED | Yes |
| `modified_metaverse_files/frontend/Subway.html` | `<METAVERSE_ROOT>/frontend/Subway.html` | MODIFIED | Yes |

# 4. Server Setup

Requirements:

- XAMPP Apache for the Metaverse frontend and PHP API.
- MySQL for the existing Metaverse login system and Market3D progress tables.
- Python virtual environment for the Market3D Flask pronunciation backend.
- Python 3.10 or newer is recommended.

Install Python dependencies:

```bat
cd /d C:\xampp\htdocs\metaverse
C:\xampp\htdocs\metaverse\.venv-market3d\Scripts\python.exe -m pip install -r requirements-market3d.txt
```

Confirmed Flask backend command:

```bat
cd /d C:\xampp\htdocs\metaverse\frontend\Market3D
C:\xampp\htdocs\metaverse\.venv-market3d\Scripts\python.exe app.py
```

Confirmed Flask host and port from runtime:

- Host: `0.0.0.0`
- Port: `5001`

Pronunciation API base:

- Test server: `http://144.214.121.34:5001/api`
- Local: `http://localhost:5001/api`
- The frontend defaults to `http://<current-page-host>:5001/api` unless `window.MARKET3D_API_BASE` is set.

# 5. Database and Storage

SQL setup is required if the Market3D tables do not already exist. Run:

```sql
source C:/xampp/htdocs/metaverse/db/migrations/20260723_market3d_progress.sql;
```

Relevant MySQL tables and columns:

- Existing `users`: `id`, `username`. Used for authenticated Metaverse user identity.
- New `market3d_progress`: `user_id`, `total_xp`, `week_xp`, `created_at`, `updated_at`.
- New `market3d_completed_items`: `id`, `user_id`, `completion_key`, `stall_key`, `chinese_text`, `jyutping`, `meaning`, `completed_at`.

Real storage method:

- Active user: existing Metaverse session and `MetaverseAPI.user.getUsername()`. PHP progress API reads `$_SESSION['user_id']`.
- XP: MySQL `market3d_progress.total_xp` and `week_xp` through `api/market3d_progress.php`.
- Completed vocabulary: MySQL `market3d_completed_items`, protected by unique `(user_id, completion_key)`.
- Words Learned: count of the authenticated user's `market3d_completed_items`.
- Leaderboard: MySQL query joining `market3d_progress` with `users`, ordered by `total_xp`.
- League/rank: calculated in the frontend from total XP and leaderboard order; no separate league column.
- Quiz rewards: Millionaire Challenge calls the progress API `add_xp` action with reason `millionaire_quiz`, updating `market3d_progress`.
- Language preference: browser localStorage key `cantonese_lang`.

Remaining localStorage use:

- `cantonese_lang`: language preference.
- `market3d_return_url`: Hub return navigation.
- `metaverse_username`, `cantonese_username`, `username`, `cantonese_user_id`: browser-side active-user cache/fallback.
- `market3d_xp_store_v1`: local cache/fallback and migration source for XP/completed vocabulary when server progress is unavailable or empty.

No production database records, passwords, or real user credentials are included.

# 6. API and Backend Files

Market3D progress chain:

```text
frontend/Market3D/market.js
-> /metaverse/api/market3d_progress.php
-> api/market3d_progress.php
-> MySQL users, market3d_progress, market3d_completed_items
```

Progress API actions:

- `get_progress`: reads server progress for the logged-in user.
- `migrate_local`: imports localStorage progress into MySQL only when server progress is empty/missing.
- `complete_item`: inserts one completed vocabulary item and awards first-time vocabulary XP.
- `add_xp`: awards Millionaire Challenge XP when `reason` is `millionaire_quiz`.
- `leaderboard`: returns users ordered by total XP.

Pronunciation chain:

```text
frontend/Market3D/market.js
-> http://<host>:5001/api/evaluate
-> frontend/Market3D/app.py
-> frontend/Market3D/evaluator.py and config.py
-> Whisper + PyCantonese
```

Main Flask routes:

- `POST /api/evaluate`
- `GET /api/model-status`
- `POST /api/jyutping`
- `GET /api/words`
- `GET /api/audio/<filename>`

# 7. Pronunciation Evaluation

MediaRecorder records browser microphone audio, then the frontend posts it to Flask `/api/evaluate`. Flask runs pretrained Whisper ASR, converts the recognised Chinese transcript to Jyutping with PyCantonese, compares expected and recognised Jyutping using normalised Levenshtein similarity, and returns score and feedback.

Confirmed scoring:

- `overall_score = jyutping_similarity`
- Pass threshold: `overall_score >= 0.80`
- CER is diagnostic only and does not directly affect `overall_score`.
- Tone digits remain part of the Jyutping string comparison.
- No direct acoustic pitch analysis is claimed.

# 8. Starting the System

1. Start XAMPP Apache.
2. Start MySQL.
3. Ensure the Market3D SQL migration has been run.
4. Start Flask:

```bat
cd /d C:\xampp\htdocs\metaverse\frontend\Market3D
C:\xampp\htdocs\metaverse\.venv-market3d\Scripts\python.exe app.py
```

5. Open:

```text
http://144.214.121.34/metaverse/frontend/main.html
```

# 9. User Access

Access flow:

```text
Login -> Cantonese Learning Hub -> Market Scene -> Market3D -> Exit -> Cantonese Learning Hub
```

Test-account credentials are provided separately by email and are not included in this ZIP.

# 10. Browser Microphone Setup

Because the test server uses HTTP, Chrome may require:

```bat
"C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="C:\ChromeMarket3DTest" --unsafely-treat-insecure-origin-as-secure="http://144.214.121.34" "http://144.214.121.34/metaverse/frontend/Market3D/market3d.html"
```

For Edge, enable `edge://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://144.214.121.34`, and restart Edge. HTTPS is recommended for production deployment.

# 11. Verification

- Login works.
- Hub loads.
- Market door opens Market3D.
- Five stalls display.
- Press `E` opens practice modal.
- Demonstration audio plays.
- Microphone recording works.
- `/api/evaluate` responds.
- Score displays.
- XP persists to MySQL.
- Repeated vocabulary gives no additional XP.
- Words Learned persists to MySQL.
- Leaderboard loads from MySQL.
- Millionaire Challenge awards XP.
- Exit returns to Hub.

# 12. Known Limitations

- Pronunciation scoring is a prototype educational scoring method.
- Whisper/ASR output is sensitive to microphone quality, noise, and speech clarity.
- No direct acoustic tone or pitch-contour analysis is performed.
- HTTP microphone access requires a browser workaround on the test server.
- localStorage remains as cache/fallback/migration support.
- Formal educational effectiveness has not been evaluated.
