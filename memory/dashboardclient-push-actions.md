---
name: dashboardclient-push-actions
description: Confirmation prompt handling for "Monthly payment found" push actions in DashboardClient.tsx
metadata:
  type: project
---

## Summary

Implemented confirmation prompt handling for the "Monthly payment found" push notification actions (`?act=make` and `?act=not`) in DashboardClient.tsx.

### Changes Made

1. **Added `pendingAct` state** (line 272):

   ```typescript
   const [pendingAct, setPendingAct] = useState<{ action: "make" | "not"; name: string } | null>(null);
   ```

2. **Added URL parameter detection** (lines 325-331) in the existing `useEffect`:
   - Detects `?act=make` or `?act=not` when `scroll=ins`
   - Sets `pendingAct` state with the action and payee name
   - Preserves the URL with `scroll=ins` for the dialog to render

3. **Added `handleAct` async function** (after line 948):
   - Handles `act=make`: dismisses the detection in the database, allows user to add recurring from Bills & recurring
   - Handles `act=not`: permanently dismisses the detection (score: Infinity)
   - Navigates back to `/dashboard?scroll=ins` after handling

4. **Added Dialog component** (lines 1526-1554):
   - Renders a confirmation dialog when `pendingAct` is set
   - Two options: "Make recurring" or "Not recurring"
   - Appropriate lede text explaining each option
   - Submit/cancel buttons with correct labels

5. **Added Dialog import** (after line 94):
   ```typescript
   import Dialog from "./ui/Dialog";
   ```

### Flow

When a "Monthly payment found" push notification is clicked:

1. `sw.js` appends `&act=make` or `&act=not` to the URL
2. DashboardClient.tsx detects the parameters and shows a confirmation dialog
3. User chooses "Make recurring" or "Not recurring"
4. The action is recorded in `forecast_dismissals` table
5. User is navigated back to the dashboard
