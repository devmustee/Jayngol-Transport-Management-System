# What's New and Tours of New Updates

Status: Built, 17 December 2026, with the four suggested choices in section 8.

## 1. Goal

When the app changes, each member of staff:

- **is told once**, in plain words, about the changes that matter to their work;
- can tap **Show me** and be walked through the change on the real page;
- can **look back** at past updates at any time.

The Owner and Manager can see who has read the updates.

## 2. What exists today

| Part | What it does | What is missing |
| --- | --- | --- |
| **Tours** (`src/guide/tours.ts`, `src/components/tour.tsx`) | Four tours: Welcome, Closing your cash, The Bank check, Taking a payment. Each lights up parts of one page, step by step. | None covers anything added since 20 November. |
| **Welcome card** | Offered once on Home to new staff, until finished or skipped. | Nothing similar for staff who already know the app. |
| **Guide** (`/guide`) | Explains how each page works. | Does not say what changed, or when. |
| **Tours taken** (`/guide/progress`) | Shows the Owner and Manager who finished or skipped each tour. | Nothing about updates. |

So the tour tool is ready. What is missing is the list of updates, the notice, and the new tours.

**No database change is needed.** The `guide_progress` table already keeps one row per person per id. An update is saved there as `news-<id>`, beside the tours.

## 3. What staff will see

### A. A card on Home

It looks like the Welcome card and sits in the same place:

> **New: waiver history for every operator**
> See how often, how many days and how much you have waived for each person.
> **Show me** · **See all (3)** · **Not now**

- It shows only the newest unread update, however many are waiting.
- **Not now** puts the card away for every update waiting. It returns only when something newer is released.
- **Show me** marks that update read and puts the others away, so the card does not come back with the next one. They stay New on the What's new page.
- It never shows together with the Welcome card. New staff see Welcome first.
- It never covers a page where someone is working. It is on Home only.

### B. A What's new page (`/whats-new`)

- All updates, newest first, grouped by date. Unread ones are marked **New**.
- Each has a title, one or two sentences, and buttons: **Show me** (if it has a tour), **Open the page**, and **Read the Guide**.
- Opening the page marks everything on it as read.
- It is in the menu beside Guide, with a small gold dot while anything is unread. On a phone the dot is also on **More**, because the page is inside that menu.
- It is gold, not red. Red stays for urgent notices.

### C. Short tours of the new pages

They use the same tour tool, with 3 to 5 steps each. They can be taken again from What's new and from the Guide.

### D. Updates on Tours taken

One extra line per update: "5 of 7 have read it". The new tours appear on that page without extra work.

## 4. The first updates

Everything here is already live. All of it is for the Owner, Manager and Assistant Manager.

| Released | Update | Page | Tour |
| --- | --- | --- | --- |
| 16 Dec | **Waiver history for every operator**, with two reports | `/waivers` | Yes |
| 16 Dec | **Contribution history and reports** | `/contributions/history` | Yes |
| 16 Dec | **Filters and reports on Operator savings** | `/deposits` | Yes |
| 16 Dec | **Code numbers beside operator names** in reports | `/reports` | No, one sentence is enough |
| 27 Nov | **Find unpaid balances** by period and days unpaid, and sort them | `/arrears` | Yes |
| 27 Nov | **Week, month and all-time totals** on Expenses | `/expenses` | No, one sentence is enough |
| 27 Nov | **A warning when a cash count looks too low** | `/cash` | No. Shown only to those who close cash |

Supervisors have no updates in this list, because none of these pages are theirs. They see no card, dot or menu item until there is something for them.

### The four new tours

1. **Waiver history** (`/waivers`): the All waivers and By operator tabs → the period chips → search and reason → the totals → the report links.
2. **Contribution history** (`/contributions/history`): the period chips → the figures → the report links → the weeks.
3. **Operator savings** (`/deposits`): the total held → the report links → the period chips → search and filters → the totals.
4. **Unpaid balances** (`/arrears`): the period → days unpaid → sort → the totals.

Steps point only at things all three roles can see. The Owner has no Reverse button, for example, so no step points at it.

## 5. Rules

- **Only your own work.** Each update has a permission, the same as tours and Guide topics. Nobody is told about a page they cannot open.
- **New staff are not shown old news.** Only updates released after a person's login was created count as unread. Older ones are still on the page.
- **Read follows the person, not the phone.** Reading it on a phone clears it on the computer too.
- **Only changes staff will notice.** Speed, security and behind-the-scenes fixes are left out, so the card stays worth reading.
- **Ids never change once released**, or everyone would see the update again.
- **No push message or bell notice.** The bell stays for money and work that needs action.

## 6. Building it

1. **`src/guide/updates.ts`** (new): the list. Each entry has `id`, `date`, `title`, `body`, `permission`, `page`, and optionally `tour` and `topic`. `updatesFor(role)` goes in `src/guide/index.ts`.
2. **`src/services/guide-progress.ts`**
   - `guideState(ctx)`: this person's updates, marked read or unread, using `users.created_at`. The layout already loads this person's progress rows on every page, so both come from that one query.
   - `saveUpdatesSeen(ctx, ids, status)`: `done` means read, `skipped` means the card was put away. An id that is not one of theirs is refused.
   - `tourReport`: add read counts for updates.
3. **`src/app/(staff)/whats-new/page.tsx`** (new). Marking as read happens in the browser once the page is open, not while the server prepares it. Otherwise Next.js loading the page early, before a tap, could mark it read.
4. **`src/components/tour.tsx`**: the card on Home, sharing its look with the Welcome card.
5. **`src/app/(staff)/layout.tsx` and `src/components/nav.tsx`**: the menu item, an optional dot on a menu item, and the dot on More. The dot is also read out as "new updates" for screen readers.
6. **`src/guide/tours.ts`**: the four tours, and `data-tour` markers on the four pages. Markers go on parts that show even when the list is empty, so a tour always has something to point at.
7. **Account page**: a What's new link on phones, beside the Guide link.

### Adding an update later

Add one entry to `updates.ts` in the same commit as the change itself. The tour is optional. The card, page, dot and read counts follow without more work.

### Tests (`tests/guide.test.ts`)

- Every update has a unique id, a real date, a real page, and a tour and topic that exist.
- Anyone told about an update can also take its tour and open its page.
- Supervisors see none of the first seven. The cash warning is not shown to the Owner.
- Reading clears it for that person only. Putting the card away keeps the dot.
- A login created after an update does not see it as new.
- Someone else's update id is refused.

Then, in the browser on phone and computer sizes: the card, the dot, and all four tours from start to finish, as the Owner and the Manager, with sample data.

## 7. What stays the same

- The four tours there now, and everyone's record of taking them.
- The bell and notices.
- The operators' own pages. Operators have no tours, and nothing released here is for them.

## 8. Decisions to confirm

1. **Who sees it.** Suggested: staff only. Or operators too, with their own updates on their portal? That would need its own page.
2. **How strongly to show it.** Suggested: a small card on Home that can be put away. Or a full-screen message at the next login?
3. **How far back to start.** Suggested: the seven updates since 27 November. Or only the four from 16 December?
4. **Who writes updates.** Suggested: they are added with each release, so nothing can be announced before it is live. Or a form where the Manager types announcements? That is a larger job and needs a database table.

## 9. Order of work

1. The updates list, read and unread, and tests.
2. The What's new page, the menu item and the dot.
3. The card on Home.
4. The four tours and their markers.
5. Read counts on Tours taken.

Steps 1 to 3 are useful on their own and can go live before the tours.
