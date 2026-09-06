# BACKEND INTEGRATION PLAN
## MemorySaathi Frontend Analysis

**Generated from:** `src/App.tsx` (1915 lines, single-file React app)

---

## 1. Current Frontend Structure

### Tech Stack
- **Framework:** React 19 + TypeScript + Vite
- **Styling:** Inline styles (no CSS modules, Tailwind config present but unused)
- **Architecture:** Single `App.tsx` with all components defined inline
- **State Management:** React hooks (`useState`, `useCallback`, `useEffect`, `useRef`)
- **Routing:** Custom screen-based navigation (no React Router)

### Project Structure
```
src/
├── App.tsx                 # Entire application (all components, logic, mock data)
├── main.tsx                # Entry point
├── index.css               # Minimal global styles
├── vite-env.d.ts           # Vite types
└── imports/pasted_text/
    └── memorysaathi-ui-spec.md  # UI specification document
```

### Screen Flow
---

## 2. User Roles

| Role | Key | Dashboard Screen | Capabilities |
|------|-----|-----------------|--------------|
| **Patient** | `patient` | `patient-dashboard` | Play cognitive games, view memory bank, manage routine, view profile |
| **Caregiver** | `caregiver` | `caregiver-dashboard` | View patient metrics, performance reports, memory bank contributions |
| **Doctor** | `doctor` | `doctor-dashboard` | View longitudinal trends, session history, clinical notes, export reports |
| **Admin** | `admin` | `admin-dashboard` | Manage users, patients, activities, view analytics |

---

## 3. Main Features Already Implemented (Frontend Only)

### Patient Features
- **Cognitive Activities (10 games across 5 domains):**
  - Recall: Family Recall, Who Is This?, Relationship Match
  - Recognition: Who Is This?
  - Attention: Focus & Find, What's Missing?
  - Orientation: Daily Orientation, Routine Next
  - Language: Category Sort, Word Association
  - Sensory: Sound Recognition
- **Memory Bank:** 4 tabs (People, Places, Objects, Events) with photo cards, add/edit flow
- **Routine & Reminders:** Timeline view, add reminder, voice toggle
- **Profile/Settings:** Language, voice, accessibility, notifications, connected caregivers, privacy, sync status

### Caregiver Features
- **Dashboard:** 3 metric blocks (Recall, Attention, Orientation %) with trends
- **Notifications:** Amber alert for incomplete sessions
- **Performance Reports:** Bar chart (30 days), recent activity log, memory bank shortcut
- **Patient switching** (hardcoded "Priya")

### Doctor Features
- **Patient selector** dropdown
- **Longitudinal trend charts** (4 domains, tabbed)
- **Session history** table
- **Clinical notes** add/view
- **Export authorized report** button
- **Disclaimer strip** (non-diagnostic)

### Admin Features
- **User management** table (name, role, status, last active)
- **Patient management** table (name, age, language, caregiver, status)
- **Activity library** management (add/edit activities)
- **Analytics:** Total active patients, avg engagement, language distribution

### Shared/UI Components
- Top bar with language switcher (EN/HI/AS/BN), role pill, sync status
- Bottom navigation (role-aware)
- Game shell with progress, encouragement, hints
- Modal bottom sheets (add memory, add reminder, clinical note)
- AI badge ("Observed engagement", "AI personalized")
- Empty states, offline banner
```
Splash → Onboarding → Login → Role-based Dashboard
                                           ├── Patient: Dashboard → Activities → Games → Memory Bank → Routine → Profile
                                           ├── Caregiver: Dashboard → Reports → Memory Bank → Profile
                                           ├── Doctor: Dashboard (patient selector, charts, session history) → Profile
                                           └── Admin: Dashboard (users, patients, activities, analytics) → Profile
```