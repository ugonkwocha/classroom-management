# Private Zoho Invoice test on staging

[Open the test](https://staging.9jacodekids.com/admissions?view=zoho) as Super-admin, or choose **Admissions → Admissions workspace → Zoho test · Private**. The adjacent **Paid invoices · Trial** tab is the separate shared exercise with fictional families.

Use the other business’s authorised **.com** login. Leave the academy login, invoice templates, email settings and automations alone. A separate browser profile can help keep the logins distinct.

## Connect once for a test session

1. In [Zoho Invoice](https://invoice.zoho.com/), open the organisation menu and select **Manage Organizations**. Copy the approved business’s full numeric [organisation ID](https://www.zoho.com/invoice/api/v3/introduction/) into staging. The business can share a contact email with the academy. Leave the contact settings unchanged.
2. In the same Zoho profile, open the [Zoho API Console](https://api-console.zoho.com/). Select **Self Client**. If you need to create one, follow [Zoho’s Self Client instructions](https://www.zoho.com/developer/oauth/self-client/overview.html). Leave existing app credentials and integrations intact.
3. From the **Client Secret** tab, enter the client ID and secret directly into the staging form. Never post a password, client secret, code or token in chat, a screenshot or a support ticket.
4. Use **Copy permissions** in staging. In Zoho, choose **Generate Code**, paste the two permissions below, add a description such as “Private invoice test” and select the same business if prompted. [Zoho’s code normally expires after three minutes](https://www.zoho.com/developer/oauth/self-client/authorization-code-flow.html), so generate it last.

   `ZohoInvoice.settings.READ,ZohoInvoice.invoices.READ`

5. Enter the code in staging, tick the confirmation and choose **Check organisation**. The CMS checks that exact ID and displays the business name from Zoho and the last four digits of its ID. No invoices are requested yet.
6. If the details match the intended business, choose **Confirm and start private test**. Otherwise choose **Cancel connection**. Wait for **Watching for payments** before testing a payment.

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

## Practise Admissions with a real payment

Open **Zoho test · Private**. Choose **Open Admissions** on a newly paid invoice. To reuse an invoice paid before this session, enter its complete number under **Use an earlier paid invoice** and choose **Find invoice**. An exact match opens the scenario picker directly. You can reuse one payment for all four exercises.

The green panel shows the real invoice number, payer, currency, amount and available payment date. Choose a fictional family below. The amount and payer name do not determine the programme, number of children or family identity.

| Scenario | Steps to test |
| --- | --- |
| New parent | Prepare the WhatsApp reply, mark the invoice and link as shared, try the parent form, choose a course and submit. Select a class and place the child. |
| Already registered | Look up the sample registration, check the contact, confirm the details and use the registration. Place the child without repeating the form. |
| Returning parent | Find the sample family, select two children and their courses, confirm the choices and enrol. Place each child separately. |
| Private plan | Choose a fictional tutor and recurring time for the sample eight-lesson plan, then place the learner. No tutor booking is made. |

Use **Share invoice** to simulate a WhatsApp reply. After placing a child, expand **Preview placement email**. Use **Change scenario** to try another journey. **Restart sample** resets only the selected exercise. Reopening the same private session restores the latest saved step for each scenario. Unsaved choices are temporary.

## Check payment detection

Keep the private tab visible. When the business next receives payment, follow its usual process in Zoho. Avoid recording a fictional payment in the business’s books. The CMS only reads invoice status. It cannot verify a bank deposit.

| Check | Expected result |
| --- | --- |
| Start the test | No previously paid invoices appear. |
| Look up an earlier invoice | Only an exact, unique, fully paid match is added. A partial number does not reveal suggestions. |
| An invoice remains unpaid or partly paid | It stays out of the list. |
| A new or older invoice becomes fully paid | The next check shows its number, customer name, amount, currency and available payment date. |
| Refresh the tab or select **Check now** | Each currently paid invoice appears once. |
| Open another staff login or a different Super-admin session | It cannot read or edit your private results. The shared trial still uses only sample invoices. |
| Select **Disconnect** | Staging clears the connection and returns to setup. This does not change Zoho’s settings. |

## Boundaries of this release

- The server checks the full ID against the single approved ID in its staging configuration, then verifies that Zoho returned that exact [organisation](https://www.zoho.com/invoice/api/v3/organizations/). The last four digits are for display only. The server requests [paid invoices](https://www.zoho.com/invoice/api/v3/invoices/) for that ID only after you confirm. Confirmation applies only to this lookup and login. The test never automatically selects a default account.
- Each check reads the paid list, including historical invoice summaries. The first scan keeps only paid IDs for comparison. A newly paid invoice or an explicitly selected earlier invoice must have paid status, a positive total and zero balance. If the invoice disappears or its payment details change, the next successful refresh discards the associated practice. The test requests up to ten pages of 200 records per check and stops if it cannot read the full list.
- Refresh runs every 60 to 150 seconds while the tab is visible. Returning to the screen during the same session checks for newly paid invoices. It does not run a background worker or install a webhook.
- The session lasts up to one hour, subject to CMS sign-in expiry or a server restart. The server holds the access token, comparison IDs and current results in process memory. It discards the client secret, grant code and refresh token after setup. It does not store credentials or invoices in the CMS database. Use **Disconnect** before leaving a shared device. Each new connection starts a fresh comparison.
- Practice progress lives only in the initiating session on the server. Disconnect, expiry or a server restart clears it. The exercise has no access to real family matching, enrolment, placement, tutor bookings, PDF forwarding, email, WhatsApp or Meta actions. No payments or progress enter the shared staff queue.
