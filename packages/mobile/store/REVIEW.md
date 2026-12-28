# Derasarium · Store review draft

**Internal preview only. Submission is on hold.** Version 0.7.0, build 7 uses the staging identifier `com.derasarium.app.staging`. Neither the debug APK nor the unsigned Android App Bundle is a store release. No store credentials belong in this folder.

Before enabling Google or Apple, complete the [provider setup and real-device review](../../../docs/SOCIAL_SIGN_IN.md). Verify relay recovery and Apple grant revocation during completed account erasure before public submission.

## Store listing

Open `out/field-guide.html` from the mobile workspace after generating the preview to review it offline. Use `listing.en-US.json` as the English copy draft. The public brand is **Derasarium**. The legal provider and seller name still require verification. Proposed inbox `support@derasarium.com` is an internal suggestion only. Do not list it until a responsible person can receive and answer a test message.

| Field | Preview for review |
| --- | --- |
| Primary category | Games |
| Business model | Free. Offline practice without registration. Online play requires an account. Free coins have no cash value. |
| Privacy | [Staging privacy](https://staging.derasarium.com/privacy) |
| Support | [Staging contact](https://staging.derasarium.com/contact) |
| Account deletion | [Staging web request](https://staging.derasarium.com/delete-account) |
| Tournament rules | [Staging rules](https://staging.derasarium.com/rules) |

Keep these addresses out of the live listings. Review the [Apple product page](https://developer.apple.com/app-store/product-page/) and [Play listing](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en) on both consoles. The preview pack contains five unmodified Chromium screens per device size, a Play icon and a Play feature graphic. Check the checksum inventory in `preview.json`. Recapture the shipping interface on devices and compare against [Apple screenshots](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) and [Play assets](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en).

## Review notes for the test team

1. From a fresh install, turn off the network. Open any game from the library. In Competitive Sudoku, use Pencil to mark candidates, then enter a digit normally. Return to the library. Confirm the remaining games also open offline.
2. Reconnect. Choose Account and use a dedicated, preverified review account. Supply credentials privately in each console. Arrange a second test player for duels and tournament review and a separate disposable account for deletion. Confirm sign-in, password recovery and review access for the full review period. Never grant staff access.
3. Choose Play online, invite the second player, finish a duel and check both results. Open Tournaments, inspect the rules and select a two-player coin bracket. Confirm the entry only on test accounts. Check both results and balances.
4. Open Privacy and Support from Account. Open competition rules from Tournaments. Open Delete account, close it and check that the account still works. On the dedicated disposable account only, enter the current password, check the permanent deletion acknowledgement and submit. Confirm the reference remains available on the web after signing in. A receipt means the request was received. It does not confirm erasure.
5. Verify the browser link on an uninstalled device, including password recovery. Test network interruption before and after submission. Confirm retries show a single outstanding request.

## Deletion operations

The proposed service target is completion **within 30 days of receipt**. It needs staffing, retention and legal review. See [Apple's in-app requirement](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion) and [Google's web and app requirements](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en).

1. An authorized support operator checks Command Center each working day for **Verified deletion request**, assigns an owner, notes the receipt time and tracks the deadline. The server creates an ACCOUNT record with an `account-deletion-` ID. A subject, player message or pasted reference alone is insufficient. Do not request passwords or verification codes.
2. Confirm the associated account using the system record. Escalate inability to sign in, suspected account takeover, unresolved matches or disputes and applicable holds to the designated privacy owner. Use a verified contact channel to acknowledge, explain delays and confirm the outcome. There is no ordinary chat thread or automated completion message for these requests.
3. Before executing any request, obtain an approved erasure procedure covering sessions, profile and identifiers, social and support data, game records, providers and backups. Record what must be retained, why, who may access it and when it expires. Never edit ledgers or settlement history in the support console. Escalate any conflict to the privacy owner. Do not perform ad hoc database changes.
4. Have an authorized operator verify actual removal or approved de-identification and retained exceptions. Keep minimal audit evidence. Notify the player through the verified channel before resolving the receipt. Resolving a ticket only changes ticket status. Reopen an incorrectly resolved request. The staging implementation covers intake and tracking. The [Phase 6 synthetic rehearsal](../../../docs/PHASE6_READINESS.md) covers local de-identification and simulated Apple revocation. Live erasure, exception handling and completion notices must still be implemented and rehearsed.

## Disclosure worksheet

Reconcile the shipping package, WebView, backend and service providers against [Apple app privacy](https://developer.apple.com/app-store/app-privacy-details/), [Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) and the [Play user data policy](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en). Record collection, purpose, required or optional status, linkage, recipients, sharing, tracking, protection, deletion and retention per category. This draft does not certify any console answers.

| Data to inventory | Use and next verification |
| --- | --- |
| Local practice state, preferences and favorites | Check what stays on the device and what online features transmit. Test clearing storage separately from account deletion. |
| Username, email, user ID, authentication and verification records, policy acceptance | Account and recovery. Verify linkage, email provider retention, session expiry and abuse controls. |
| Gameplay, match history, opponents, rankings, coin entries, results and invitations | Multiplayer, settlement, integrity and player-visible results. Check public visibility and lawful retention. |
| Profile, friend activity, messages, support content and deletion receipts | Social and support features. Verify staff access, moderation, provider sharing and redaction. |
| IP and request logs, browser and device signals, failures, usage counts and account activity | Security, abuse prevention, analytics and diagnostics. Inspect hosting, Cloudflare analytics and Turnstile configuration and actual network traffic, including embedded pages. |
| Native dependencies and required-reason APIs | Inspect the signed archive and each SDK manifest, signatures and Xcode privacy report. The app manifest currently declares an empty required-reason API list. Confirm that result against the final binaries. |

## Submission holds

- [ ] Verify legal operator, seller, contact channel, supported regions and player age eligibility. Approve final policies, contest terms and retention schedule.
- [ ] Implement and rehearse fulfilment, recovery for inaccessible accounts and completion notices with a designated owner. Validate both deletion paths end to end.
- [ ] Complete provider and network audits, [Apple SDK review](https://developer.apple.com/support/third-party-SDK-requirements/), privacy disclosures, Data safety and export compliance.
- [ ] Review [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) §§4.2, 4.7 and 5.3. Document native/offline value, assess hosted game rules including indexing, universal links and age controls if applicable, and verify contest eligibility and sponsor disclosures. Complete both stores’ age, content, social safety and games policy reviews.
- [ ] Obtain separate authorization for production infrastructure, permanent IDs and stable public privacy, support, rules and deletion URLs. Keep cash features disabled.
- [ ] Set up authorized Apple and Google developer accounts, distribution signing, private review credentials and test availability. Confirm current Play testing eligibility and rollout requirements in the console.
- [ ] Build and verify an iOS archive with [Apple's required SDK](https://developer.apple.com/news/upcoming-requirements/) and a signed [Android App Bundle](https://developer.android.com/guide/app-bundle) against [Play's target SDK](https://developer.android.com/google/play/requirements/target-sdk). Test upgrades and recovery through TestFlight and a Play test track.
- [ ] Complete physical phone and tablet tests, accessible layouts, offline and reconnect behavior and final screenshots. Record evidence by revision and secure separate submission authorization.
