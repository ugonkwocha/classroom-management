# Zoho invoices and class placement on staging

[Open Admissions → Paid invoices](https://staging.9jacodekids.com/admissions?view=zoho). The badge shows who has access to the test business. **Practice with sample invoices** is a separate shared exercise with fictional families.

**Staging sends real class emails.** Use a family with inboxes you control. Check every guardian and learner address shown before placing a learner. Staff with the usual permissions can see enrolments, payment records, rosters and email logs.

Use the other business’s authorised **.com** login. Leave the academy login, invoice templates, email settings and automations alone. A separate browser profile can help keep the logins distinct.

## Using the unified Admissions workspace

- **Registrations** supports [reviewing a paid invoice and enrolling directly](./ADMISSIONS_2E.md#try-2e2d-on-staging). Start here for families already registered in the CMS, especially when a payment covers several batches. Check the parent’s payment proof before confirming. Class placement remains a separate step.

- **Paid invoices** opens the connected Zoho queue for authorised staff. Start with the invoice when you have one. Matching, family creation, WordPress import, enrolment and placement are available there. Opening an invoice or using the register does not send an email.
- **Enrollments** shows the shared register to Admin and Super-admin. Search for a student and choose **Manage** to review their class, move them or resend the assignment email. Open **Waitlist** for claims and placement. **Program enrollment summary** shows totals by program and year. A completed invoice leaves the Completed view after 30 days. Enrolment records remain in the register.
- **Find family or registration** opens the family search. **WordPress registrations** lets you preview a form before payment. For a separately confirmed payment, import the form or use **Returning family payment** for a family already on file. Check for an existing enrolment first. Never record the same payment twice.
- **Import history** retains WordPress and returning family records, corrections, CRM retries and applicable confirmations. **Administration → Form Mappings** maintains program and batch mappings.
- Customer Support can open a family, use the paid waitlist or work from a shared invoice. The Support waitlist shows a first name, surname initial, programme, year and batch. Verify the family and course before placement.
- Old Confirmed Registrations and Enrollments bookmarks redirect to the corresponding Admissions views for authorised staff.

## Use the staging connection

On the device with **Automatic renewal on**, check the business and select **Enable shared mode** once. This moves the remembered grant and saved work to the staging server, after Zoho reconfirms the approved business and its current paid list. The previous browser link stops working. The original baseline stays in place. Existing saved invoices and new payments appear together. A previous invoice you only looked up may need to be retrieved again. **Enable background checks privately** performs the same transfer with owner-only access.

| Who | Shared mode |
| --- | --- |
| Connection owner (Super-admin) | Manage sharing, check Zoho now, look up earlier paid invoices, disconnect, and perform Admissions work. Looking up an invoice adds it to the shared queue. Private practice attached to an invoice stays with the owner. |
| Other Super-admin and Admin | Review payments and matches, enrol learners and place them. |
| Designated Customer Support | Enrol against a confirmed paid invoice, review matches and place enrolled learners. Admin retains responsibility for checking the bank. |
| Other Customer Support | Review matches and place enrolled learners. Ask Admin or a designated officer to activate a new enrolment. |
| Supervisor, tutor, parent and student | No access to the invoice queue. |

**Switch to private → Make private** restricts invoice access immediately to the owner. Open staff screens refresh about every 15 seconds while visible. The switch cannot recall details someone already saw. Background checks continue. CMS purchases, enrolments, placements and email logs keep their normal permissions. **Switch to shared → Share invoices** restores team access to current and future payments. Neither switch resets progress or requests a code. Concurrent edits and submissions from an old mode are refused. Refresh and check the saved step before retrying.

The staging server checks Zoho even with Admissions closed. A scan is scheduled every three minutes per page of paid results, plus up to 15 seconds for the worker to pick it up. This leaves room for manual checks and renewals within [Zoho’s API limits](https://www.zoho.com/invoice/api/v3/introduction/). **Refresh queue** reads the last result from staging. **Check Zoho now** requests a fresh scan. If a check fails, the last good list remains visible. Temporary errors retry after ten minutes. A revoked grant requires the owner to reconnect. Enrolment and placement from this queue pause on failed or overdue checks.

The server encrypts the refresh credentials, approved organisation, baseline, current invoice summaries and saved steps at rest. Access tokens and matching contact hints stay in server memory. The owner's role, active status and security version are checked before access or scheduled scans. A suspended connection must be cleared by the owner after recovering access. Sharing changes and disconnection are audited without invoice details. **Disconnect test business → Disconnect and clear queue** removes the server connection and saved queue, including samples. Reconnecting requires a new code. Use the visibility switch to retain the queue.

## Initial setup when there is no server connection

Choose **Remember this browser** to keep the connection and confirmed Admissions steps across hourly access-token expiry, CMS sign-ins and staging restarts. Only your Super-admin account in the browser profile you used to connect can resume it. On a shared computer, leave this option unchecked for a temporary test lasting up to an hour. A previous temporary connection cannot be upgraded because the CMS discarded its refresh token.

1. In [Zoho Invoice](https://invoice.zoho.com/), open the organisation menu and select **Manage Organizations**. Copy the approved business’s full numeric [organisation ID](https://www.zoho.com/invoice/api/v3/introduction/) into staging. The business can share a contact email with the academy. Leave the contact settings unchanged.
2. In the same Zoho profile, open the [Zoho API Console](https://api-console.zoho.com/). Select **Self Client**. If you need to create one, follow [Zoho’s Self Client instructions](https://www.zoho.com/developer/oauth/self-client/overview.html). Leave existing app credentials and integrations intact.
3. From the **Client Secret** tab, enter the client ID and secret directly into the staging form. Never post a password, client secret, code or token in chat, a screenshot or a support ticket.
4. Use **Copy permissions** in staging. In Zoho, choose **Generate Code**, paste the two permissions below, add a description such as “Private invoice test” and select the same business if prompted. [Zoho’s code normally expires after three minutes](https://www.zoho.com/developer/oauth/self-client/authorization-code-flow.html), so generate it last.

   `ZohoInvoice.settings.READ,ZohoInvoice.invoices.READ`

5. Enter the code in staging, select **Remember this browser** if desired, tick the authorisation and choose **Check organisation**. The CMS checks that exact ID and displays the business name from Zoho and the last four digits of its ID. No invoices are requested and no credentials are saved to the database at this point.
6. If the details match the intended business, choose **Confirm and start private test**. Otherwise choose **Cancel connection**. Wait for **Watching for payments**. A remembered connection also shows **Automatic renewal on**.

### Return to a browser-only test before transfer

- Sign back in to staging in the same browser profile and reopen **Zoho test · My invoices**. The CMS uses [Zoho’s Self Client refresh flow](https://www.zoho.com/developer/oauth/self-client/authorization-code-flow.html) as needed. You can close the tab or sign out without disconnecting Zoho.
- A browser already showing **Automatic renewal on** saves new steps automatically. Older simulations remain separate until you review the learners and select **Enrol**. No previous placement sends an email automatically.
- Reconnecting on another browser with **Remember this browser** replaces the old connection and its practice. Clearing cookies, changing the account security version, or going 30 days without renewal or a save requires a fresh connection. Signing in as a different person on the same browser does not unlock the connection.
- **Disconnect → Disconnect and clear progress** removes the connection, private invoice links and examples. Shared enrolments, seats, payment history and email logs remain on staging. To keep your work, choose **Keep connection** and sign out instead. This does not change Zoho's account settings. To revoke the grant at Zoho as well, use the provider's account controls.
- If Zoho is temporarily unavailable, retry after a minute. If it revokes the grant, reconnect with a new code.

## If Zoho declines the connection

The form clears the client secret and one-time code after submission. Before a retry, correct the issue below and paste the secret again. Generate a fresh code last if the previous one was sent or has expired. Never send either value to anyone.

| Message | What to check |
| --- | --- |
| One-time code rejected | Copy the complete code shown after **Create**, from the same Self Client. Submit once during the selected validity period. |
| Client ID or client secret rejected | Check the API Console domain is `api-console.zoho.com` and copy both values from the same **Client Secret** tab. Leave existing credentials intact. |
| Permissions rejected | Use **Copy permissions** on staging and paste that text only into the **Scope** field in Zoho. |
| Organisation ID not approved | Check the full ID in Manage Organizations. Only the single approved ID is accepted. This check happens before the CMS sends the code to Zoho. |
| Zoho returned a different organisation ID | Check the numeric ID in Manage Organizations and the business selected in the API Console. |
| Profile matches the academy | The organisation’s registered name and website are still checked. Pause and verify which business you selected. Leave the profile unchanged. |
| Missing organisation details or inactive organisation | Pause retries. Share only the warning text. |
| Unexpected API domain, request format error or no usable token | Pause retries. Share just the text of the error banner so the integration can be checked. |

Zoho documents the [Self Client code exchange](https://www.zoho.com/developer/oauth/self-client/authorization-code-flow.html) and [causes of client errors](https://help.zoho.com/portal/en/kb/accounts/faqs-troubleshooting/faqs/oauth/articles/invalid-client-or-invalid-client-secret).

## Find a paid invoice

| Tab | What appears here |
| --- | --- |
| **Needs attention** | New payments, including those awaiting registration. Check a changed or unavailable enrolment here too. |
| **In progress** | Enrolled learners awaiting a class. If one of two siblings has a place, the invoice stays here. |
| **Completed** | All linked learners have places. **View details** shows the learners, classes and email status without sending another email. |
| **All invoices** | Every paid invoice in the connected queue, including older placements. Search by invoice number, payer, linked guardian or learner. Filter by programme, batch and inclusive payment dates. |

The **Completed** tab covers 30 days from the last learner’s placement. At 30 days the invoice remains searchable in **All invoices**. This changes visibility only. The browser-only test has a separate expiry. Looking up a payment, viewing details, sending another email, transferring a learner or completing a course does not restart the window.

On refresh, the CMS checks the linked enrolments against the current class roster. Returning a learner to the waitlist moves the invoice to **In progress**. Placing the last learner again starts a new window. A failed class email flags the invoice for follow-up in **Email Logs** without changing the placement. Sample exercises never count as placements.

## Match a payment and enrol

1. Choose **Open Admissions** on a paid invoice in **Paid invoices**. The owner can retrieve an earlier payment using the exact number under **Use an earlier paid invoice**.
2. Review the suggestions. Confirm the guardian, phone ending and children. A payer can be someone other than the guardian. A match never creates a record or chooses learners automatically.
3. Use one of these routes on the invoice.

| Situation | What to do |
| --- | --- |
| Returning family | Select **View learners** or **Find existing family**. Search by a family, guardian or learner name, full guardian email, phone or WhatsApp number. Choose the children, programme, batch and courses. Select **Enrol**. |
| WordPress form submitted | Choose **Review registration** on a suggestion, or **Import from WordPress**. Search by name, email, phone or submission ID. Check the parent, all children, courses and mapped batch. Confirm any matching CMS family and link each existing learner or add a sibling. Select **Import and enrol**. |
| New family without a submission | Select **+ Create family** and enter the confirmed guardian details, required phone and optional WhatsApp preference. Only record consent that the guardian has given. Add all siblings and choose courses before selecting **Create family and enrol**. |
| Paid before registering | Keep the invoice open or return later. Select **Refresh matches** after the form is submitted. Use the submission ID if the payer and guardian names differ. |

The CMS checks the first 25 unlinked invoices in the list and checks later invoices when opened. It ranks earlier confirmed enrolments for the same Zoho customer in the connected paid list, matching contact details if available, reversed names and similar names. Matches show the reason. Raw customer IDs and contact hints stay in server memory. This comparison uses the currently connected business and its available paid rows. Disconnecting clears the connection.

Automatic WordPress matching compares up to ten mapped submissions from the latest twenty Fluent Forms entries with the invoice inside the CMS. It never sends the payer name to WordPress. A manual WordPress search sends only the entered search term or ID. Check the WordPress connection and active form mappings if the results are unavailable. Older records can be found by direct search.

WordPress import rechecks the submission and mapping when you confirm. An already imported submission, changed form, ambiguous household or unmapped date requires review. A submission spanning multiple batches needs **Admissions → Find family or registration → WordPress registrations**. Do not enrol the same payment again from Zoho. The form, children, staging payment history, waitlist and invoice link are saved together. New enrolments use the CMS price and appear in the shared waitlist. Email is sent only on placement.

## Match one payment to the learners

Choose every learner covered by this invoice in the same programme and batch. **Payment breakdown** compares the paid amount with the active CMS prices. Review the proposed rate for each child, especially when an invoice covers different discounts. A matching total cannot establish which child qualifies for a discount.

For a ₦108,000 Weekend Club payment, two ₦54,000 Early Bird places match. Choosing a ₦60,000 standard place for one learner puts the total ₦6,000 above the payment and disables **Enrol**. Check the learner list, rates and invoice with the administrator. Only exact whole-naira matches can proceed. There is no exchange rate or rounding. If a rate changes while the page is open, reopen the family and review the new prices.

On confirmation the server checks the selections and all prices again. One transaction saves the purchase, confirmed payment, learner allocations, waitlist entries and invoice link. A pending waitlist entry takes its selected rate. A previously paid entry blocks the whole submission. No class email is sent at this step.

Find the **PUR-** reference in the open or completed invoice. Search that reference in **Admissions → Enrollments** and choose **Manage** to see the payment and learner amounts together. A new payment for a later programme or batch gets a new reference. **Other purchases** shows earlier or later linked registrations for the same learner. The 30-day Completed filter does not remove these records. Existing records are not assigned guessed references.

The shared Paid invoices queue includes invoice numbers, payer names, amounts, dates and progress. Outside that queue, the CMS records the selected amounts and purchase reference. Internal Zoho identifiers, the payer field and the invoice document are excluded from the register. The shared amounts add up to the paid total, so administrators can infer that total. An opaque audit identifier prevents reuse after disconnect. The staging trial locks the matched amounts and skips CRM. Separately confirmed WordPress imports and manual paid admissions also receive purchase references. Their existing administrative correction and pricing rules still apply.

## Place learners and check email

1. Select a class and check the schedule and recipients. **Place and email** reserves a seat, updates the roster and sends the course’s active class assignment template. Eligible active guardians receive the class details. A learner with an email address receives a student copy. Only CMS data is used in these emails.
2. Open **Communications → Email Logs** to check delivery. Sent means the provider accepted the email. Check the inbox or delivery status to confirm arrival. A failed send leaves the seat assigned. Check the address and use the existing resend action for the failed recipient.
3. To finish later, sign out without disconnecting. Choose **In progress → Resume Admissions**. **Refresh queue** reads the CMS again, including placements made through **Admissions → Enrollments**. Use **Transfer or check email** from the invoice or Enrollments for subsequent placement changes.

An archived family, an ambiguous or flagged primary guardian, a closed batch, a conflicting active claim or an existing paid enrolment requires review. The CMS checks course, capacity, current recipients and the active template before placing from Zoho. If the selected learner’s contacts change, refresh and check the list again. Officers can also use **Admissions → Enrollments → Waitlist → Review placement** without opening Zoho. An active claim reserves the case for that officer until release or expiry.

## Transfer a group learner or refer an exception

1. Open **Paid invoices → Completed → View details** or find an active learner in **Enrollments**. Choose **Transfer or check email**. A preview leaves the current assignment unchanged.
2. Customer Support can move a learner to another class of the same course, programme and batch. Select the class, review the time and seats, record the reason and confirm parent agreement. **Transfer and email** changes the roster and sends updated details that replace the earlier assignment. Staging sends real emails.
3. For a course or batch change, record the request and choose **Refer to Admin**. The current seat stays assigned. The destination seat is checked again when Admin acts. A referral appears in **Enrollments → Admin review**. Admin or Super-admin can also initiate a transfer directly.
4. Admin reviews the requested class, records a decision, verifies parent agreement and confirms the fee for any course or batch change. The active CMS rate for the original price category must equal the fee recorded for that learner. If the rate is missing, inactive or different, leave the seat in place and review payment separately. A transfer cannot move a learner across programmes or edit a payment.
5. **Close review without changes** records the decision and keeps the existing placement. Reopen a changed case before acting.

## Follow up on email

Admin and Super-admin can open **Enrollments → Email issues** for failed or bounced messages on active placements. Open the learner and choose **Retry failed email** beside a current, eligible address. A bounce needs an address check. **Resend assignment email** in the register sends the current assignment to all eligible addresses again. A previous class email cannot be resent from Email Logs after a transfer. Check Email Logs if no delivery is recorded. A delivery problem never requires a second placement.

## Optional sample exercises

Choose **Sample exercises** for fictional scenarios, including the one-to-one timetable. Choose **Use CMS family** to return to the staging directory. The two paths keep separate progress for the same invoice.

| Scenario | Steps to test |
| --- | --- |
| New parent | Prepare the WhatsApp reply, mark the invoice and link as shared, try the parent form, choose a course and submit. Select a class and place the child. |
| Already registered | Look up the sample registration, check the contact, confirm the details and use the registration. Place the child without repeating the form. |
| Returning parent | Find the sample family, select two children and their courses, confirm the choices and enrol. Place each child separately. |
| Private plan | Choose a fictional tutor and recurring time for the sample eight-lesson plan, then place the learner. No tutor booking is made. |

Use **Share invoice** to simulate a WhatsApp reply. After placing a child, expand **Preview placement email**. Use **Change scenario** to try another journey. **Restart sample** resets only the selected exercise and retains its history.

### Resume a sample

1. With **Automatic renewal on**, confirm a step and wait for **Saved privately**. For example, enrol two siblings and place one. Opening a form or selecting an option without submitting it does not save a step.
2. Sign out of staging. Return to this tab with the same account and browser profile. Allow the CMS to recheck the payment in Zoho.
3. Choose **Resume sample** or reopen **Sample exercises** for the invoice and choose **Returning parent**. Place the second child. **Change scenario** opens any other saved exercises for that payment.

## Check payment detection

Close the tab after enabling background checks. For a browser-only test, leave the tab visible. When the business next receives payment, follow its usual process in Zoho. Avoid recording a fictional payment in the business’s books. The CMS only reads invoice status. It cannot verify a bank deposit.

| Check | Expected result |
| --- | --- |
| Start the test | No previously paid invoices appear. |
| Look up an earlier invoice | Only an exact, unique, fully paid match is added. A partial number does not reveal suggestions. |
| An invoice remains unpaid or partly paid | It stays out of the list. |
| A new or older invoice becomes fully paid | The next check shows its number, customer name, amount, currency and available payment date. |
| Refresh the tab or select **Check now** | Each currently paid invoice appears once. |
| Change to private mode | Only the owner can retrieve the invoice list. Other authorised staff retain normal access to CMS enrolments. |
| Restore shared mode | Admin and Customer Support can resume saved work. Private practice on an invoice stays hidden. |
| Keep the remembered test open for more than an hour | The next check renews access when needed without repeating the code exchange. |
| Sign out and back in before moving to the server | After checking Zoho, the test restores saved scenarios and history. Earlier invoices with saved steps return automatically. Look up an earlier payment again if you only viewed it. |
| Zoho cannot complete a scan | Retry once Zoho is available. An incomplete scan preserves saved work. |
| Confirm **Disconnect and clear progress** | Staging clears the connection and practice and returns to setup. Zoho settings remain unchanged. |

## Boundaries of this release

- The server checks the full ID against the single approved ID in its staging configuration, then verifies that Zoho returned that exact [organisation](https://www.zoho.com/invoice/api/v3/organizations/). The last four digits are for display only. The server requests [paid invoices](https://www.zoho.com/invoice/api/v3/invoices/) for that ID only after you confirm. The test never automatically selects a default account.
- Each check reads the paid list, including historical invoice summaries. The first scan keeps only paid IDs for comparison. A newly paid invoice or an explicitly selected earlier invoice must have paid status, a positive total and zero balance. If the invoice disappears or its payment details change, the next successful refresh discards the invoice link and associated practice. Shared records remain available in Enrollments and need staff review. The test requests up to ten pages of 200 records per check and stops if it cannot read the full list.
- Before transfer, browser-only checks run every 60 to 150 seconds while the tab is visible. Neither mode installs a webhook.
- A temporary connection discards the client secret, grant code and refresh token after setup. It ends after up to an hour, on CMS sign-in expiry or a server restart.
- Before transfer, remembering a browser saves an encrypted record of the client credentials, refresh token, approved organisation ID, original comparison IDs and start time in the staging database. An invoice with saved work adds its ID and a payment fingerprint. The private invoice link stores the selected family, guardian, learner, enrolment, programme, batch, course and class identifiers plus the save time and version. Optional sample scenarios retain the most recent 15 events each. Actual names, contact details, invoice numbers, amounts, payment dates and access tokens stay out of the saved record.
- Before transfer, the browser receives a random Secure, HttpOnly, SameSite=Strict cookie. Decryption also requires the staging application secret and the same account and security version. A successful renewal or progress save extends the 30-day limit. Expired records are unusable and are pruned on access or the next connection.
- Directory requests use the same authenticated session and paid invoice checks as saved steps. Search results and current class details are read afresh. A single transaction saves each confirmed step and any remembered link. Only a successful placement triggers the class email. Sample exercises remain simulated. This test never changes Zoho, syncs the test payment to the CRM, forwards a PDF, sends WhatsApp messages, books private tutors or reports Meta conversions.
