# 📣 Trainer Setup & User Guide — WhatsApp & Email CRM

A complete, non-technical step-by-step guide for trainers to connect **WhatsApp** and **Email**, target attendees, send personalized campaigns with attachments, and schedule automated deliveries.

---

## 🧭 Quick Navigation Map

Open your **Workspace** and **Sub-Workspace (Batch / Event)** from the left sidebar, then click the **📣 WhatsApp & Email** tab at the top.

| Section on Screen | What It Does |
| :--- | :--- |
| **Top Bar** | Shows live status badges for **WhatsApp** & **Email**, country code (`91`), safe delay (`3–7s`), and **🔄 Sync Attendees**. |
| **✍️ Campaign Composer (Left)** | Choose channel (**WA / Email / Both**), pick a template, write your message, insert merge tags, attach Image/PDF, preview, and **Send** or **Schedule**. |
| **🎯 Audience Targeting (Right)** | Filter registered students (**All / Status / Present / Absent**), search, select recipients, and toggle **🔕 DND**. |
| **⏰ Scheduled Campaigns** | Lists upcoming scheduled messages waiting for automatic server delivery (with **Cancel** option). |
| **📝 Saved Sub-Workspace Templates** | Your reusable batch-specific message templates (**Use / Edit / Delete**). |
| **📜 Sent Campaign History** | Complete log of all sent & delivered scheduled campaigns with expandable **👥 View Recipients**. |

---

## 📱 Part 1: How to Connect Your Mobile WhatsApp

You only need to link your phone **once** — the session stays saved on the server.

### Step-by-Step
1. In the **📣 WhatsApp & Email** top bar, click the green **`Connect WA`** button.
2. Wait 3–5 seconds for the **QR Code** to appear inside the connector box.
3. On your mobile phone:
   - Open **WhatsApp** (or **WhatsApp Business**).
   - **Android**: Tap the **⋮ (three dots)** at top-right → **Linked devices** → **Link a device**.
   - **iPhone**: Tap **Settings** at bottom-right → **Linked Devices** → **Link a Device**.
4. Point your phone camera at the QR code on your computer screen.
5. Within a few seconds, the top badge turns green: **`Connected (+91XXXXXXXXXX)`**.

- **If the QR code gets stuck:** Click **`🔄 Fresh QR`** in the top bar and confirm to clear any stale session and generate a fresh QR code.
- **To switch WhatsApp numbers:** Click **`Disconnect WA`**, then click **`Connect WA`** and scan with the new phone.

---

## 📧 Part 2: How to Connect Your Email (Gmail App Password & Other Providers)

### A. Setting Up Gmail *(Recommended — Takes 1 Minute)*
Google blocks regular Gmail login passwords for third-party apps. Instead, create a free **16-character App Password** once:

#### Step 1: Turn On 2-Step Verification *(skip if already enabled)*
1. Go to https://myaccount.google.com/security and sign in to your Gmail.
2. Under **"How you sign in to Google"**, click **2-Step Verification** and turn it **ON**.

#### Step 2: Generate Your 16-Character App Password
1. Open https://myaccount.google.com/apppasswords *(also linked inside the app's `📧 Email SMTP` drawer)*.
2. In the **App name** box, type **`Trainer Studio`** (or your academy name).
3. Click **Create**.
4. Copy the **16-letter code** Google shows you (e.g., `abcd efgh ijkl mnop`) before closing the popup.

#### Step 3: Save & Verify in the App
1. Go back to **📣 WhatsApp & Email** and click **`📧 Email SMTP`** in the top bar.
2. Fill in:
   - **Email Provider**: `Gmail (smtp.gmail.com)`
   - **Sender Display Name**: Your name or academy name (e.g., `Pradeep Training Academy`)
   - **Email Address (SMTP User)**: Your full Gmail address (e.g., `you@gmail.com`)
   - **Password / App Password**: Paste the **16-letter App Password** *(spaces are removed automatically)*
3. Click **`💾 Save & Verify SMTP`**.
4. Click **`✉️ Send Test Email`** to confirm it arrives in your inbox.

### B. Using Outlook, Zoho, Yahoo, or Custom Domain Email
1. Click **`📧 Email SMTP`** and choose **Outlook / Office 365**, **Zoho Mail**, **Yahoo Mail**, or **Custom SMTP Server**.
2. Enter your credentials (and Host/Port/SSL if Custom), then click **`💾 Save & Verify SMTP`** and **`✉️ Send Test Email`**.

---

## 🎯 Part 3: Selecting & Filtering Your Audience

The **🎯 Audience Targeting** panel on the right automatically loads everyone who registered via your active **📝 Form & QR**.

1. Click **`🔄 Sync Attendees`** anytime new students register.
2. Use the **Filter Dropdown**:
   - **All Registered** — Everyone in this batch/event.
   - **By Registration Status** — e.g., only `Pending` (payment reminders) or only `Confirmed` / `Approved` (Zoom/venue links).
   - **Attendance: Present** — Pick a session (from **✅ Attendance**) to message attendees who joined.
   - **Attendance: Absent** — Pick a session to follow up with students who missed class (e.g., send recording/LMS link).
3. Use **Search**, **All / None**, or checkboxes to select specific recipients.
4. Click **`🔔`** on any student to toggle **`🔕 DND`** (opted-out students are automatically skipped in broadcasts).

---

## ✍️ Part 4: Composing a Message (WhatsApp, Email, or Both)

1. **Choose Delivery Channel(s)**: **`WA Only`**, **`Email Only`**, or **`Both`** (`💬 WhatsApp` + `📧 Email`). When Email is selected, fill in **📧 Email Subject**.
2. **Templates**: Pick a built-in template from **`⚡ Load Starter Template...`** (*Confirmation, Session Reminder, LMS Portal Access, Missed Session Follow-Up, Feedback, Next Batch Offer*), or click **`💾 Save Template`** to save custom templates per batch.
3. **Merge Tags**: Click any chip (`{{name}}`, `{{reg_number}}`, `{{event_name}}`, `{{event_date}}`, `{{venue}}`, `{{portal_link}}`, `{{group_link}}`, `{{status}}`, plus custom form fields) to personalize each message automatically.
4. **Formatting**: Use **B** (`*bold*`), **I** (`_italic_`), and **S** (`~strike~`) — works natively on WhatsApp and formats cleanly in Email.
5. **Attachments (Optional)**: Attach an **Image URL**, **PDF/Document URL**, or **Upload Local Image / PDF** (up to 10 MB).
6. **Verify Preview**: Check the green **Live Preview** bubble and **`📋 Sending To`** recipient strip before sending.

---

## 🚀 Part 5: Sending Now vs. Scheduling for Later

### Send Immediately
1. Verify **Country Code** (`91`) and **Safe Delay** (`3–7s`).
2. Click **`🚀 Send via ... (X)`** → review the **Confirmation Modal** → click **`✅ Send Now`**.
3. Track live progress (`✅ WA • ✅ Email`) and use **`⏸ Pause`**, **`▶ Resume`**, or **`⏹ Stop`** anytime.

### Schedule for Later
1. Click **`📅 Schedule`** next to Send.
2. Pick a quick preset (**`+5 min`**, **`+15 min`**, **`+1 hour`**, **`Tomorrow 9:00 AM`**) or a custom **Date & Time**, then click **`⏰ Schedule Delivery`**.
3. Scheduled campaigns run automatically on the server even if you close the tab, then move into **📜 Sent Campaign History** (tagged **`⏰ Scheduled`**) with expandable **`👥 View Recipients`** results.

---

## 🛡️ Part 6: Safety Tips & Troubleshooting

- **WhatsApp Account Safety**: Keep **Safe Delay** at **`3–7s`** (or `5–10s` for 100+ contacts) and always test on your own number first.
- **QR Stuck on Generating**: Click **`🔄 Fresh QR`** in the top bar.
- **Gmail `535-5.7.8 BadCredentials`**: Use a **16-character App Password**, not your regular Gmail password.
- **Student shows `📧 Missing`**: Add an **Email** field in **📝 Form & QR** for future registrations.
- **Email landed in Spam**: Mark it **Not Spam / Move to Inbox** once so future emails land directly in Inbox.
