// Inactive reviewed transport design. Policy shape/hash is never an acquisition grant.
// Production START admission must independently select a recorded timed window and authentic consumer context.
import crypto from "node:crypto";
import { types } from "node:util";
import { A6_C265_FINITE_CAPACITY_SHA256, A6_PROSPECTIVE_WINDOW_DESIGN, A6_C237_EXCLUDED_TARGETS, A6_C237_CAPACITY_SHA256, A6_C249_CAPACITY_SHA256, A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256, isC341FinitePilotWindow, validateA6AcquisitionWindow } from "../shared/a6FreshnessCapacity.js";
import { ALLTRAILS_DIAGNOSTIC_POLICY, ALLTRAILS_DIAGNOSTIC_POLICY_SHA256,
  validateAllTrailsDiagnosticWindow } from "./acquisition-alltrails-diagnostic-policy.mjs";
import { isMicrosoftDiagnostic, MICROSOFT_DIAGNOSTIC_POLICY, MICROSOFT_DIAGNOSTIC_POLICY_SHA256,
  validateMicrosoftDiagnosticWindow } from "./acquisition-microsoft-diagnostic-policy.mjs";
import { BARKBOX_DIAGNOSTIC_POLICY, BARKBOX_DIAGNOSTIC_POLICY_SHA256, BARKBOX_DIAGNOSTIC_SCHEMA,
  validateBarkBoxDiagnosticWindow } from "./acquisition-barkbox-diagnostic-policy.mjs";
import { C260_COMPLETION_SCHEMA, C260_COMPLETION_CAPACITY, C260_COMPLETION_CAPACITY_SHA256,
  C260_UNTOUCHED_URLS, C260_UNTOUCHED_POLICY_SHA256, C260_WIX_URL,
  C261_COMPLETION_SCHEMA, C261_COMPLETION_CAPACITY, C261_COMPLETION_CAPACITY_SHA256, C261_WIX_TERMINAL_POLICY_SHA256,
  C265_COMPLETION_SCHEMA, C265_COMPLETION_CAPACITY, C265_COMPLETION_CAPACITY_SHA256, C265_YMCA_URL,
  C263_COMPLETION_SCHEMA, C263_COMPLETION_CAPACITY, C263_COMPLETION_CAPACITY_SHA256, C263_SETTLED_429_URL, C263_EXCLUDED_429_HOSTS,
  isCompletionSourceWindow, validateCancellationCompletionWindow } from "./acquisition-cancellation-completion-policy.mjs";

import { C324_DIAGNOSTIC_POLICY, C324_DIAGNOSTIC_POLICY_SHA256, isC324FifthRedirectDiagnostic,
  validateC324DiagnosticHop, validateC324FifthRedirectDiagnostic } from "./acquisition-c324-fifth-redirect-policy.mjs";
import { C326_DIAGNOSTIC_POLICY, C326_DIAGNOSTIC_POLICY_SHA256, isC326FabFitFunDiagnostic,
  validateC326FabFitFunDiagnostic } from "./acquisition-c326-fabfitfun-diagnostic-policy.mjs";
import { C327_FABFITFUN_REDIRECT, isC325SourceSuccessor, isC327SourceSuccessor, isPartialSourceSuccessor,
  partialSourceTransport, validatePartialSourceSuccessor, validateC325MicrosoftHop,
  validateC327FabFitFunHop } from "./acquisition-c323-source-successor-policy.mjs";
import { isC265ScopedRenewal, validateC265ScopedRenewalWindow, c265ScopedRenewalTransport } from "./acquisition-c265-renewal-policy.mjs";

const freeze = value => {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const canonical = value => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value && typeof value === "object" ? "{" + Object.keys(value).sort().map(key => JSON.stringify(key)
    + ":" + canonical(value[key])).join(",") + "}" : JSON.stringify(value);
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = detail => { throw Object.assign(new TypeError("prospective transport: " + detail),
  { code: "ACQUISITION_WINDOW_TRANSPORT_INVALID" }); };

// Exact retained137 initial URLs: 124 HEAD,13 prior-successful GET, no fallback.
// Redirect hosts are narrowed to retained observations. Pilot hosts retain the original exact www transport restriction.
export const PROSPECTIVE_TRANSPORT_POLICY = freeze({
  "schemaVersion": 1,
  "type": "a6-prospective-transport-policy-design",
  "state": "INACTIVE_NO_EXECUTION_AUTHORITY",
  "executionAuthority": false,
  "sourceIntakeSha256": "ed85cf399837e5e2b760bce256d14670787c5218268e7805ab9e397f9261faf0",
  "cancellationUrlSetSha256": "42ee079c11cde638ec85cb29abc6c0a0a39800d0ec74891f6139718057c0cca0",
  "retainedMethodEvidenceSha256": "39e4ce09ab45f3c48774c8ba7af870ced822cc52339b404e2909934aed5d1369",
  "registrationPolicySha256": "6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf",
  "scope": "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
  "rules": {"oneAttemptPerPhaseTarget":true,"noRetries":true,"noMethodFallback":true,"everyRedirectCounts":true,"noPhaseBorrowing":true,"stopHttpStatuses":[403,429],"stopScope":"ENTIRE_WINDOW","maxRedirects":5,"httpsOnly":true,"pinnedPublicDns":true,"tlsVerificationRequired":true,"noAuthentication":true,"noPaidEndpoint":true,"noRobotsBypass":true,"redirectHostPolicy":"EXACT_RETAINED_HOSTS_OR_EXISTING_PILOT_HOST"},
  "phaseMaxima": {"integration":237,"registrationOnePay":2,"registrationPayPal":2,"anchor":4,"scoped":4,"scopedGroups":[2,2]},
  targets: [
    {"phase":"anchor","initialUrl":"https://www.onepay.com/credit-card","method":"GET","maximumStarts":2,"groupIndex":0,"allowedRedirectHosts":["www.onepay.com"]},
    {"phase":"anchor","initialUrl":"https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard","method":"GET","maximumStarts":2,"groupIndex":1,"allowedRedirectHosts":["www.paypal.com"]},
    {"phase":"integration","initialUrl":"https://account.adobe.com/plans","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.adobe.com"]},
    {"phase":"integration","initialUrl":"https://account.grammarly.com/subscription","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.grammarly.com","redirect.grammarly.com","www.grammarly.com"]},
    {"phase":"integration","initialUrl":"https://account.microsoft.com/services","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.microsoft.com","login.live.com","login.microsoftonline.com"]},
    {"phase":"integration","initialUrl":"https://account.noom.com/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.noom.com"]},
    {"phase":"integration","initialUrl":"https://account.proton.me/dashboard","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.proton.me"]},
    {"phase":"integration","initialUrl":"https://account.protonvpn.com/dashboard","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.protonvpn.com"]},
    {"phase":"integration","initialUrl":"https://account.ring.com/account/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.ring.com","ring.com"]},
    {"phase":"integration","initialUrl":"https://account.tidal.com/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.tidal.com","login.tidal.com"]},
    {"phase":"integration","initialUrl":"https://account.uber.com/membership","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.uber.com","auth.uber.com"]},
    {"phase":"integration","initialUrl":"https://accounts.intuit.com/","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["accounts.intuit.com"]},
    {"phase":"integration","initialUrl":"https://admin.shopify.com/settings/billing","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["admin.shopify.com"]},
    {"phase":"integration","initialUrl":"https://app.dashlane.com/settings/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["app.dashlane.com"]},
    {"phase":"integration","initialUrl":"https://app.whoop.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["app.whoop.com"]},
    {"phase":"integration","initialUrl":"https://apps.apple.com/account/subscriptions","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.apple.com","apps.apple.com"]},
    {"phase":"integration","initialUrl":"https://auth.max.com/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["auth.hbomax.com","auth.max.com"]},
    {"phase":"integration","initialUrl":"https://care.siriusxm.com/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["care.siriusxm.com"]},
    {"phase":"integration","initialUrl":"https://central.bitdefender.com/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["central.bitdefender.com"]},
    {"phase":"integration","initialUrl":"https://chat.openai.com/settings/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["chat.openai.com","chatgpt.com"]},
    {"phase":"integration","initialUrl":"https://classpass.com/account/membership","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["classpass.com"]},
    {"phase":"integration","initialUrl":"https://claude.ai/settings","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["claude.ai"]},
    {"phase":"integration","initialUrl":"https://customercenter.wsj.com/manage-subscriptions","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["customercenter.wsj.com"]},
    {"phase":"integration","initialUrl":"https://customerservice.costco.com/app/answers/answer_view/a_id/1308/~/how-can-i-cancel-my-costco-membership%3F","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["customerservice.costco.com"]},
    {"phase":"integration","initialUrl":"https://ec.nintendo.com/my/membership","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["ec.nintendo.com"]},
    {"phase":"integration","initialUrl":"https://github.com/settings/copilot","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["github.com"]},
    {"phase":"integration","initialUrl":"https://help.doordash.com/consumers/s/article/How-do-I-cancel-my-Dashpass-subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["help.doordash.com"]},
    {"phase":"integration","initialUrl":"https://help.hinge.co/hc/en-us/articles/36311108859411-Adjusting-or-Canceling-Your-Subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["help.hinge.co"]},
    {"phase":"integration","initialUrl":"https://help.lyft.com/hc/en-us/all/articles/360037342653-Lyft-Pink","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["help.lyft.com"]},
    {"phase":"integration","initialUrl":"https://help.nytimes.com/hc/en-us/articles/360003499613","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["help.nytimes.com"]},
    {"phase":"integration","initialUrl":"https://help.talkspace.com/hc/en-us/articles/360000287003-Plan-Cancellation-and-Refund-Policy","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["help.talkspace.com"]},
    {"phase":"integration","initialUrl":"https://helpcenter.washingtonpost.com/hc/en-us/articles/360000177571-How-to-cancel-your-digital-only-subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["helpcenter.washingtonpost.com"]},
    {"phase":"integration","initialUrl":"https://legal.fabfitfun.com/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["legal.fabfitfun.com"]},
    {"phase":"integration","initialUrl":"https://manage.wix.com/account/billing","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["manage.wix.com","users.wix.com"]},
    {"phase":"integration","initialUrl":"https://medium.com/me/settings/membership","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["medium.com"]},
    {"phase":"integration","initialUrl":"https://members.crunch.com/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["members.crunch.com"]},
    {"phase":"integration","initialUrl":"https://mubi.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["mubi.com"]},
    {"phase":"integration","initialUrl":"https://my.1password.com/settings/billing","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["my.1password.com"]},
    {"phase":"integration","initialUrl":"https://my.kaspersky.com/","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["my.kaspersky.com"]},
    {"phase":"integration","initialUrl":"https://my.lifetime.life/account.html","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["my.lifetime.life"]},
    {"phase":"integration","initialUrl":"https://my.malwarebytes.com/account/subscriptions","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["my.malwarebytes.com"]},
    {"phase":"integration","initialUrl":"https://my.nordaccount.com/dashboard/nordvpn/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["my.nordaccount.com"]},
    {"phase":"integration","initialUrl":"https://my.norton.com/extspa/subscriptions","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["my.norton.com"]},
    {"phase":"integration","initialUrl":"https://my.surfshark.com/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["my.surfshark.com"]},
    {"phase":"integration","initialUrl":"https://myaccount.google.com/payments-and-subscriptions","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["accounts.google.com","myaccount.google.com"]},
    {"phase":"integration","initialUrl":"https://myaccount.mcafee.com/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["myaccount.mcafee.com"]},
    {"phase":"integration","initialUrl":"https://myaccount.nytimes.com/seg/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["myaccount.nytimes.com","www.nytimes.com"]},
    {"phase":"integration","initialUrl":"https://one.google.com/settings","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["accounts.google.com","one.google.com"]},
    {"phase":"integration","initialUrl":"https://platform.openai.com/settings/organization/billing","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["platform.openai.com"]},
    {"phase":"integration","initialUrl":"https://quizlet.com/settings","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["quizlet.com"]},
    {"phase":"integration","initialUrl":"https://secure.hulu.com/account","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["auth.hulu.com","secure.hulu.com"]},
    {"phase":"integration","initialUrl":"https://slack.com/plans","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["slack.com"]},
    {"phase":"integration","initialUrl":"https://store.playstation.com/en-us/subscriptions","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["store.playstation.com"]},
    {"phase":"integration","initialUrl":"https://support.babbel.com/hc/en-us/articles/205600298-Canceling-a-subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["support.babbel.com"]},
    {"phase":"integration","initialUrl":"https://support.blinkist.com/en/articles/10033387-how-do-i-cancel-my-subscription-or-free-trial","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["support.blinkist.com"]},
    {"phase":"integration","initialUrl":"https://support.calm.com/hc/en-us/articles/115002473607-How-to-Cancel-Your-Subscription-or-Free-Trial","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["support.calm.com"]},
    {"phase":"integration","initialUrl":"https://support.espn.com/hc/en-us/articles/40377550796308-Cancelling-Your-ESPN-Select-or-Unlimited-Subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["support.espn.com"]},
    {"phase":"integration","initialUrl":"https://support.google.com/youtube/answer/6308278","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["support.google.com"]},
    {"phase":"integration","initialUrl":"https://support.rosettastone.com/cancel-your-subscription/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["support.rosettastone.com"]},
    {"phase":"integration","initialUrl":"https://support.spotify.com/us/article/cancel-premium/","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["support.spotify.com"]},
    {"phase":"integration","initialUrl":"https://support.wagwalking.com/en_us/what-is-wag-premium-pp-S1ZIz0mQ5","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["support.wagwalking.com"]},
    {"phase":"integration","initialUrl":"https://tubitv.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["tubitv.com"]},
    {"phase":"integration","initialUrl":"https://tv.youtube.com/welcome/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["tv.youtube.com"]},
    {"phase":"integration","initialUrl":"https://us02web.zoom.us/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["us02web.zoom.us"]},
    {"phase":"integration","initialUrl":"https://webapp.simplisafe.com/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["webapp.simplisafe.com"]},
    {"phase":"integration","initialUrl":"https://webflow.com/dashboard/account/billing","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["webflow.com"]},
    {"phase":"integration","initialUrl":"https://workspace.google.com/dashboard","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["accounts.google.com","workspace.google.com"]},
    {"phase":"integration","initialUrl":"https://www.24hourfitness.com/members/cancel/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.24hourfitness.com"]},
    {"phase":"integration","initialUrl":"https://www.alltrails.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.alltrails.com"]},
    {"phase":"integration","initialUrl":"https://www.amazon.com/kindle-dbs/ku/ku-central","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.amazon.com"]},
    {"phase":"integration","initialUrl":"https://www.amazon.com/mc","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.amazon.com"]},
    {"phase":"integration","initialUrl":"https://www.amazon.com/music/settings","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.amazon.com"]},
    {"phase":"integration","initialUrl":"https://www.amcplus.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.amcplus.com"]},
    {"phase":"integration","initialUrl":"https://www.audible.com/account/overview","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.amazon.com","www.audible.com"]},
    {"phase":"integration","initialUrl":"https://www.barkbox.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.barkbox.com"]},
    {"phase":"integration","initialUrl":"https://www.beachbodyondemand.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["shop.bodi.com","www.beachbodyondemand.com","www.bodi.com"]},
    {"phase":"integration","initialUrl":"https://www.betterhelp.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.betterhelp.com"]},
    {"phase":"integration","initialUrl":"https://www.birchbox.com/account","method":"GET","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.birchbox.com"]},
    {"phase":"integration","initialUrl":"https://www.blueapron.com/account/details","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.blueapron.com"]},
    {"phase":"integration","initialUrl":"https://www.britbox.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.britbox.com","www.britbox.com"]},
    {"phase":"integration","initialUrl":"https://www.canva.com/settings/billing","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.canva.com"]},
    {"phase":"integration","initialUrl":"https://www.care.com/about/terms-of-use/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.care.com"]},
    {"phase":"integration","initialUrl":"https://www.chegg.com/my/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.chegg.com"]},
    {"phase":"integration","initialUrl":"https://www.chewy.com/customer-care/autoship","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.chewy.com"]},
    {"phase":"integration","initialUrl":"https://www.coursera.org/account-settings","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.coursera.org"]},
    {"phase":"integration","initialUrl":"https://www.crunchyroll.com/account/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.crunchyroll.com"]},
    {"phase":"integration","initialUrl":"https://www.dazn.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.dazn.com"]},
    {"phase":"integration","initialUrl":"https://www.deezer.com/account/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.deezer.com","www.deezer.com"]},
    {"phase":"integration","initialUrl":"https://www.discoveryplus.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["auth.discoveryplus.com","www.discoveryplus.com"]},
    {"phase":"integration","initialUrl":"https://www.disneyplus.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.disneyplus.com"]},
    {"phase":"integration","initialUrl":"https://www.dollarshaveclub.com/your-account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["us.dollarshaveclub.com","www.dollarshaveclub.com"]},
    {"phase":"integration","initialUrl":"https://www.dropbox.com/account/plan","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.dropbox.com"]},
    {"phase":"integration","initialUrl":"https://www.duolingo.com/settings/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.duolingo.com"]},
    {"phase":"integration","initialUrl":"https://www.ea.com/ea-play","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.ea.com"]},
    {"phase":"integration","initialUrl":"https://www.equinox.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["login.equinoxplus.com","www.equinox.com","www.equinoxplus.com"]},
    {"phase":"integration","initialUrl":"https://www.esportafitness.com/Pages/login.aspx","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.esportafitness.com"]},
    {"phase":"integration","initialUrl":"https://www.evernote.com/Settings.action","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["accounts.evernote.com","www.evernote.com"]},
    {"phase":"integration","initialUrl":"https://www.experian.com/help/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.experian.com"]},
    {"phase":"integration","initialUrl":"https://www.expressvpn.com/subscriptions","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["portal.expressvpn.com","www.expressvpn.com"]},
    {"phase":"integration","initialUrl":"https://www.factor75.com/about/how-to-cancel-factor-subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.factor75.com"]},
    {"phase":"integration","initialUrl":"https://www.figma.com/settings","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.figma.com"]},
    {"phase":"integration","initialUrl":"https://www.fitbit.com/settings/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.fitbit.com"]},
    {"phase":"integration","initialUrl":"https://www.fubo.tv/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.fubo.tv"]},
    {"phase":"integration","initialUrl":"https://www.funimation.com/account/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.crunchyroll.com","www.funimation.com"]},
    {"phase":"integration","initialUrl":"https://www.grubhub.com/account/manage-membership","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.grubhub.com"]},
    {"phase":"integration","initialUrl":"https://www.harrys.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.harrys.com"]},
    {"phase":"integration","initialUrl":"https://www.headspace.com/subscriptions","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.headspace.com"]},
    {"phase":"integration","initialUrl":"https://www.hellofresh.com/about/how-to-cancel-hellofresh-subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.hellofresh.com"]},
    {"phase":"integration","initialUrl":"https://www.homechef.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.homechef.com"]},
    {"phase":"integration","initialUrl":"https://www.hrblock.com/account/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.hrblock.com"]},
    {"phase":"integration","initialUrl":"https://www.instacart.com/store/account/instacart-plus","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.instacart.com"]},
    {"phase":"integration","initialUrl":"https://www.ipsy.com/glambag/settings","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.ipsy.com"]},
    {"phase":"integration","initialUrl":"https://www.lafitness.com/Pages/ContactUs.aspx/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.lafitness.com"]},
    {"phase":"integration","initialUrl":"https://www.linkedin.com/premium/cancel","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.linkedin.com"]},
    {"phase":"integration","initialUrl":"https://www.masterclass.com/account/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.masterclass.com"]},
    {"phase":"integration","initialUrl":"https://www.match.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.match.com"]},
    {"phase":"integration","initialUrl":"https://www.midjourney.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.midjourney.com"]},
    {"phase":"integration","initialUrl":"https://www.netflix.com/cancelplan","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.netflix.com"]},
    {"phase":"integration","initialUrl":"https://www.notion.so/my-account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["app.notion.com","www.notion.so"]},
    {"phase":"integration","initialUrl":"https://www.nvidia.com/en-us/account/gfn/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.nvidia.com"]},
    {"phase":"integration","initialUrl":"https://www.onepeloton.com/mymembership","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["account.onepeloton.com","www.onepeloton.com"]},
    {"phase":"integration","initialUrl":"https://www.orangetheory.com/en-us/member-portal","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.orangetheory.com"]},
    {"phase":"integration","initialUrl":"https://www.pandora.com/account/settings","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.pandora.com"]},
    {"phase":"integration","initialUrl":"https://www.paramountplus.com/account/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.paramountplus.com"]},
    {"phase":"integration","initialUrl":"https://www.peacocktv.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.peacocktv.com"]},
    {"phase":"integration","initialUrl":"https://www.philo.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.philo.com"]},
    {"phase":"integration","initialUrl":"https://www.planetfitness.com/my-account/subscription","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.planetfitness.com"]},
    {"phase":"integration","initialUrl":"https://www.samsclub.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.samsclub.com"]},
    {"phase":"integration","initialUrl":"https://www.sho.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.paramountplus.com","www.paramountpluswithshowtime.com","www.sho.com"]},
    {"phase":"integration","initialUrl":"https://www.skillshare.com/settings/payments","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.skillshare.com"]},
    {"phase":"integration","initialUrl":"https://www.sling.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.sling.com"]},
    {"phase":"integration","initialUrl":"https://www.squarespace.com/account/billing","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.squarespace.com"]},
    {"phase":"integration","initialUrl":"https://www.starz.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.starz.com"]},
    {"phase":"integration","initialUrl":"https://www.statefarm.com/customer-care","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.statefarm.com"]},
    {"phase":"integration","initialUrl":"https://www.stitchfix.com/settings/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.stitchfix.com"]},
    {"phase":"integration","initialUrl":"https://www.strava.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.strava.com"]},
    {"phase":"integration","initialUrl":"https://www.tonal.com/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["shopify.com","www.tonal.com"]},
    {"phase":"integration","initialUrl":"https://www.walmart.com/plus/account","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.walmart.com"]},
    {"phase":"integration","initialUrl":"https://www.ymca.org/","method":"HEAD","maximumStarts":6,"groupIndex":null,"allowedRedirectHosts":["www.ymca.org"]},
    {"phase":"registrationOnePay","initialUrl":"https://www.onepay.com/credit-card","method":"GET","maximumStarts":2,"groupIndex":0,"allowedRedirectHosts":["www.onepay.com"]},
    {"phase":"registrationPayPal","initialUrl":"https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard","method":"GET","maximumStarts":2,"groupIndex":1,"allowedRedirectHosts":["www.paypal.com"]},
    {"phase":"scoped","initialUrl":"https://www.onepay.com/credit-card","method":"GET","maximumStarts":2,"groupIndex":0,"allowedRedirectHosts":["www.onepay.com"]},
    {"phase":"scoped","initialUrl":"https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard","method":"GET","maximumStarts":2,"groupIndex":1,"allowedRedirectHosts":["www.paypal.com"]},
  ],
});
export const PROSPECTIVE_TRANSPORT_POLICY_SHA256 = digest(canonical(PROSPECTIVE_TRANSPORT_POLICY));
const targets = new Map(PROSPECTIVE_TRANSPORT_POLICY.targets.map(row => [row.phase + "\n" + row.initialUrl, row]));
const integration = PROSPECTIVE_TRANSPORT_POLICY.targets.filter(row => row.phase === "integration");
if (integration.length !== 137 || targets.size !== 143
  || digest(JSON.stringify(integration.map(row => row.initialUrl).sort())) !== A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256
  || canonical(PROSPECTIVE_TRANSPORT_POLICY.phaseMaxima) !== canonical(A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima)
  || PROSPECTIVE_TRANSPORT_POLICY.sourceIntakeSha256 !== A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256)
  fail("immutable design differs");
function fields(input, keys) {
  if (types.isProxy(input)) fail("proxy transport input refused before traps");
  if (!input || Object.getPrototypeOf(input) !== Object.prototype || Reflect.ownKeys(input).length !== keys.length)
    fail("plain exact transport fields required");
  const descriptors = Object.getOwnPropertyDescriptors(input);
  if (!keys.every(key => Object.hasOwn(descriptors, key) && descriptors[key].enumerable
    && Object.hasOwn(descriptors[key], "value"))) fail("plain exact transport fields required");
  return Object.fromEntries(keys.map(key => [key, descriptors[key].value]));
}
function safeUrl(value) {
  if (typeof value !== "string") fail("URL required");
  let url;
  try { url = new URL(value); } catch { fail("invalid URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || url.toString() !== value)
    fail("canonical HTTPS URL without credentials, fragment or alternate port required");
  return url;
}
/** Target lookup supplies policy metadata only. No campaign or caller phase string mints admission privilege. */
export function prospectiveTransportTarget(input) {
  const value = fields(input, ["phase", "initialUrl"]);
  if (typeof value.phase !== "string" || typeof value.initialUrl !== "string") fail("target fields required");
  const target = targets.get(value.phase + "\n" + value.initialUrl);
  if (!target) fail("phase/initial URL outside reviewed policy");
  return target;
}
/** Pure request shape/host/method bound. DNS, redirect provenance, authority and durable admission remain separate. */
export function validateProspectiveTransportHop(input) {
  const value = fields(input, ["phase", "initialUrl", "url", "method", "ordinal"]);
  const target = prospectiveTransportTarget({ phase: value.phase, initialUrl: value.initialUrl }), url = safeUrl(value.url);
  if (value.method !== target.method || !Number.isSafeInteger(value.ordinal) || value.ordinal < 1
    || value.ordinal > target.maximumStarts || !target.allowedRedirectHosts.includes(url.hostname)
    || (value.ordinal === 1 && value.url !== target.initialUrl)) fail("request differs from exact target/method/hop bound");
  return freeze({ type: "prospective-transport-hop-metadata", phase: target.phase, initialUrl: target.initialUrl,
    url: value.url, method: target.method, ordinal: value.ordinal, groupIndex: target.groupIndex,
    maximumStarts: target.maximumStarts, targetKey: digest(canonical({ phase: target.phase, initialUrl: target.initialUrl })),
    policySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, executionAuthority: false });
}
/** Structural comparison only: a hypothetical record matching this hash is still not authenticated approval. */
export function validateProspectiveWindowTransportBinding(input) {
  if (types.isProxy(input)) fail("proxy window input refused before traps");
  const window = isC326FabFitFunDiagnostic(input) ? validateC326FabFitFunDiagnostic(input)
    : isC324FifthRedirectDiagnostic(input) ? validateC324FifthRedirectDiagnostic(input)
    : isPartialSourceSuccessor(input) ? validatePartialSourceSuccessor(input)
    : isMicrosoftDiagnostic(input) ? validateMicrosoftDiagnosticWindow(input)
    : isC265ScopedRenewal(input) ? validateC265ScopedRenewalWindow(input)
    : isCompletionSourceWindow(input) ? validateCancellationCompletionWindow(input)
    : input?.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA ? validateBarkBoxDiagnosticWindow(input)
      : input?.schemaVersion === 7 ? validateAllTrailsDiagnosticWindow(input) : validateA6AcquisitionWindow(input);
  if (window.transportPolicySha256 !== prospectiveWindowPolicySha256(window)) fail("reviewed transport policy hash differs");
  return freeze({ type: "prospective-window-transport-binding-metadata", windowId: window.windowId,
    policySha256: prospectiveWindowPolicySha256(window), executionAuthority: false });
}

// Exact new owning-window policy. Historical object/hash above never changes.
export const C237_TRANSPORT_POLICY = freeze({ schemaVersion: 2, type: "one-913-source-and-finite-pilot-policy",
  legacyPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, capacityPolicySha256: A6_C237_CAPACITY_SHA256,
  integrationStopRuleSha256: A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  sourceMaximumStarts: 226, sourceMaximumFinalStarts: 1139, maximumOperatingStarts: 1195,
  targets: PROSPECTIVE_TRANSPORT_POLICY.targets.filter(target => target.phase !== "integration"
    || !A6_C237_EXCLUDED_TARGETS.includes(target.initialUrl)).map(target => target.initialUrl === "https://auth.max.com/subscription"
      && target.phase === "integration" ? { ...target, allowedRedirectHosts: [...target.allowedRedirectHosts, "www.hbomax.com"] } : target) });
export const C237_TRANSPORT_POLICY_SHA256 = digest(canonical(C237_TRANSPORT_POLICY));
// All 137 existing targets are refreshed once. The two established exceptions stay exact.
export const C249_TRANSPORT_POLICY = freeze({ schemaVersion: 3, type: "one-1124-refresh-and-finite-pilot-policy",
  legacyPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, capacityPolicySha256: A6_C249_CAPACITY_SHA256,
  integrationStopRuleSha256: A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  sourceMaximumStarts: 237, sourceMaximumFinalStarts: 1361, maximumOperatingStarts: 1417,
  targets: PROSPECTIVE_TRANSPORT_POLICY.targets.map(target => target.phase !== "integration" ? target
    : target.initialUrl === "https://www.alltrails.com/account" ? { ...target, method: "GET", maximumStarts: 1 }
    : target.initialUrl === "https://auth.max.com/subscription"
      ? { ...target, allowedRedirectHosts: [...target.allowedRedirectHosts, "www.hbomax.com"] } : target) });
export const C249_TRANSPORT_POLICY_SHA256 = digest(canonical(C249_TRANSPORT_POLICY));
const completionUntouched = C249_TRANSPORT_POLICY.targets.filter(target => target.phase === "integration"
  && C260_UNTOUCHED_URLS.includes(target.initialUrl));
const wix = C249_TRANSPORT_POLICY.targets.find(target => target.phase === "integration" && target.initialUrl === C260_WIX_URL);
if (completionUntouched.length !== 64 || digest(canonical(completionUntouched)) !== C260_UNTOUCHED_POLICY_SHA256 || !wix)
  fail("exact completion target set differs");
export const C260_TRANSPORT_POLICY = freeze({ schemaVersion: 4, type: "one-1246-cancellation-completion-policy",
  priorPolicySha256: C249_TRANSPORT_POLICY_SHA256, capacityPolicySha256: C260_COMPLETION_CAPACITY_SHA256,
  integrationStopRuleSha256: A6_INTEGRATION_SUCCESSOR_STOP_RULE_SHA256,
  sourceMaximumStarts: C260_COMPLETION_CAPACITY.integrationMaximum,
  targets: [...completionUntouched, { ...wix, method: "GET", maximumStarts: 2 }] });
export const C260_TRANSPORT_POLICY_SHA256 = digest(canonical(C260_TRANSPORT_POLICY));
export const C261_TRANSPORT_POLICY = freeze({ ...C260_TRANSPORT_POLICY, schemaVersion: 5,
  type: "one-1248-cancellation-completion-wix-last-policy",
  priorPolicySha256: C260_TRANSPORT_POLICY_SHA256, capacityPolicySha256: C261_COMPLETION_CAPACITY_SHA256,
  sourceMaximumStarts: C261_COMPLETION_CAPACITY.integrationMaximum, wixLast: true,
  wixTerminalEvidenceSha256: C261_WIX_TERMINAL_POLICY_SHA256,
  targets: C260_TRANSPORT_POLICY.targets.map(target => target.initialUrl === C260_WIX_URL
    ? { ...target, maximumStarts: C261_COMPLETION_CAPACITY.wixMaximum } : target),
});
export const C261_TRANSPORT_POLICY_SHA256 = digest(canonical(C261_TRANSPORT_POLICY));
export const C263_TRANSPORT_POLICY = freeze({ ...C261_TRANSPORT_POLICY, schemaVersion: 6,
  type: "one-1251-post429-cancellation-completion-policy", priorPolicySha256: C261_TRANSPORT_POLICY_SHA256,
  capacityPolicySha256: C263_COMPLETION_CAPACITY_SHA256, sourceMaximumStarts: C263_COMPLETION_CAPACITY.integrationMaximum,
  targets: C261_TRANSPORT_POLICY.targets.filter(target => target.initialUrl !== C263_SETTLED_429_URL),
});
if (C263_TRANSPORT_POLICY.targets.length !== 64
  || C263_TRANSPORT_POLICY.targets.some(target => target.allowedRedirectHosts.some(host => C263_EXCLUDED_429_HOSTS.includes(host))))
  fail("post429 target or excluded host set differs");
export const C263_TRANSPORT_POLICY_SHA256 = digest(canonical(C263_TRANSPORT_POLICY));
export const C265_TRANSPORT_POLICY = freeze({ ...C263_TRANSPORT_POLICY, schemaVersion: 7,
  type: "one-1363-final-two-cancellation-completion-policy", priorPolicySha256: C263_TRANSPORT_POLICY_SHA256,
  capacityPolicySha256: C265_COMPLETION_CAPACITY_SHA256, sourceMaximumStarts: C265_COMPLETION_CAPACITY.integrationMaximum,
  targets: C263_TRANSPORT_POLICY.targets.filter(target => [C265_YMCA_URL, C260_WIX_URL].includes(target.initialUrl)),
});
export const C265_TRANSPORT_POLICY_SHA256 = digest(canonical(C265_TRANSPORT_POLICY));
export const cancellationCompletionTransportPolicy = window => window?.schemaVersion === C265_COMPLETION_SCHEMA ? C265_TRANSPORT_POLICY
  : window?.schemaVersion === C263_COMPLETION_SCHEMA ? C263_TRANSPORT_POLICY
  : window?.schemaVersion === C261_COMPLETION_SCHEMA ? C261_TRANSPORT_POLICY
    : window?.schemaVersion === C260_COMPLETION_SCHEMA ? C260_TRANSPORT_POLICY : null;
export function prospectiveWindowPolicySha256(window) {
  if (isC326FabFitFunDiagnostic(window)) return C326_DIAGNOSTIC_POLICY_SHA256;
  if (isC324FifthRedirectDiagnostic(window)) return C324_DIAGNOSTIC_POLICY_SHA256;
  if (isPartialSourceSuccessor(window)) return digest(canonical(partialSourceTransport(window)));
  if (isMicrosoftDiagnostic(window)) return MICROSOFT_DIAGNOSTIC_POLICY_SHA256;
  if (isC265ScopedRenewal(window)) return digest(canonical(c265ScopedRenewalTransport(window)));
  if (isC341FinitePilotWindow(window)) return digest(canonical({
    ...C267_FINITE_TRANSPORT_POLICY, schemaVersion: 10,
    type: "c341-supervised-two-card-pilot-transport-policy",
    capacityPolicySha256: window.capacityPolicySha256, purposeCoreId: window.sourceBasis.purposeCoreId,
    historicalSourceRecordSha256: window.sourceRecordSha256,
  }));
  if (window.schemaVersion === 15) return window.sourceBasis
    ? digest(canonical({ ...C267_FINITE_TRANSPORT_POLICY, schemaVersion: 9,
      type: "post-c265-scoped-renewal-finite-two-record-pilot-transport-policy",
      capacityPolicySha256: window.capacityPolicySha256, sourceRecordSha256: window.sourceRecordSha256,
      sourceArtifactSha256: window.sourceBasis.artifactSha256 }))
    : C267_FINITE_TRANSPORT_POLICY_SHA256;
  if (window.schemaVersion === C265_COMPLETION_SCHEMA) return C265_TRANSPORT_POLICY_SHA256;
  if (window.schemaVersion === C263_COMPLETION_SCHEMA) return C263_TRANSPORT_POLICY_SHA256;
  if (window.schemaVersion === C261_COMPLETION_SCHEMA) return C261_TRANSPORT_POLICY_SHA256;
  if (window.schemaVersion === C260_COMPLETION_SCHEMA) return C260_TRANSPORT_POLICY_SHA256;
  if (window.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA) return BARKBOX_DIAGNOSTIC_POLICY_SHA256;
  if ([8, 9].includes(window.schemaVersion)) return C249_TRANSPORT_POLICY_SHA256;
  if (window.schemaVersion === 7) return ALLTRAILS_DIAGNOSTIC_POLICY_SHA256;
  return [5, 6].includes(window.schemaVersion) ? C237_TRANSPORT_POLICY_SHA256 : PROSPECTIVE_TRANSPORT_POLICY_SHA256;
}
export function prospectiveWindowTransportTarget(window, input) {
  if (isC326FabFitFunDiagnostic(window)) {
    const value = fields(input, ["phase", "initialUrl"]), policy = C326_DIAGNOSTIC_POLICY;
    if (value.phase !== "integration" || value.initialUrl !== policy.initialUrl) fail("only the C326 diagnostic target is permitted");
    return freeze({ ...value, method: policy.method, maximumStarts: policy.maximumStarts, groupIndex: null,
      allowedRedirectHosts: [new URL(policy.initialUrl).hostname] });
  }
  if (isC324FifthRedirectDiagnostic(window)) {
    const value = fields(input, ["phase", "initialUrl"]), policy = C324_DIAGNOSTIC_POLICY;
    if (value.phase !== "integration" || value.initialUrl !== policy.initialUrl) fail("only the C324 diagnostic target is permitted");
    return freeze({ ...value, method: policy.method, maximumStarts: policy.maximumStarts, groupIndex: null,
      allowedRedirectHosts: [...new Set(policy.hops.map(item => item.host))] });
  }
  if (isMicrosoftDiagnostic(window) || window.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA) {
    const policy = isMicrosoftDiagnostic(window) ? MICROSOFT_DIAGNOSTIC_POLICY : BARKBOX_DIAGNOSTIC_POLICY;
    const value = fields(input, ["phase", "initialUrl"]);
    if (value.phase !== "integration" || value.initialUrl !== policy.initialUrl)
      fail(isMicrosoftDiagnostic(window) ? "only the fixed Microsoft diagnostic target is permitted"
        : "only the fixed BarkBox diagnostic target is permitted");
    return freeze({ ...value, method: policy.method, maximumStarts: policy.maximumStarts, groupIndex: null,
      allowedRedirectHosts: [new URL(policy.initialUrl).hostname] });
  }
  if (window.schemaVersion === 7) {
    const value = fields(input, ["phase", "initialUrl"]);
    if (value.phase !== "integration" || value.initialUrl !== ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl)
      fail("only the fixed AllTrails diagnostic target is permitted");
    return freeze({ ...value, method: "GET", maximumStarts: 1, groupIndex: null,
      allowedRedirectHosts: ["www.alltrails.com"] });
  }
  if (![5, 6, 8, 9, 15].includes(window.schemaVersion) && !isCompletionSourceWindow(window) && !isC265ScopedRenewal(window) && !isPartialSourceSuccessor(window)) return prospectiveTransportTarget(input);
  const value = fields(input, ["phase", "initialUrl"]);
  const policy = (isPartialSourceSuccessor(window) ? partialSourceTransport(window)
    : isC265ScopedRenewal(window) ? c265ScopedRenewalTransport(window) : cancellationCompletionTransportPolicy(window)) ?? (window.schemaVersion === 15 ? C267_FINITE_TRANSPORT_POLICY : [8, 9].includes(window.schemaVersion) ? C249_TRANSPORT_POLICY : C237_TRANSPORT_POLICY);
  const target = policy.targets.find(row => row.phase === value.phase && row.initialUrl === value.initialUrl);
  if (!target || ([5, 8].includes(window.schemaVersion) && value.phase !== "integration")
    || ([6, 9, 15].includes(window.schemaVersion) && value.phase === "integration")) fail("target outside owning window");
  return target;
}
export function validateProspectiveWindowTransportHop(window, input) {
  if (isC326FabFitFunDiagnostic(window)) {
    const value = fields(input, ["phase", "initialUrl", "url", "method", "ordinal"]);
    const target = prospectiveWindowTransportTarget(window, { phase: value.phase, initialUrl: value.initialUrl });
    if (value.ordinal !== 1 || value.method !== target.method || value.url !== target.initialUrl)
      fail("C326 requires one fixed HEAD without a redirect");
    return freeze({ ...value, groupIndex: null, maximumStarts: target.maximumStarts,
      policySha256: C326_DIAGNOSTIC_POLICY_SHA256, executionAuthority: false });
  }
  if (isC324FifthRedirectDiagnostic(window)) {
    const value = fields(input, ["phase", "initialUrl", "url", "method", "ordinal"]);
    safeUrl(value.url);
    return validateC324DiagnosticHop(value);
  }
  if (isMicrosoftDiagnostic(window) || window.schemaVersion === BARKBOX_DIAGNOSTIC_SCHEMA) {
    const value = fields(input, ["phase", "initialUrl", "url", "method", "ordinal"]);
    const target = prospectiveWindowTransportTarget(window, { phase: value.phase, initialUrl: value.initialUrl });
    if (value.method !== target.method || value.ordinal !== 1 || value.url !== target.initialUrl)
      fail(isMicrosoftDiagnostic(window) ? "Microsoft diagnostic requires one fixed GET without a redirect"
        : "BarkBox diagnostic requires one fixed HEAD without a redirect");
    return freeze({ ...value, groupIndex: null, maximumStarts: target.maximumStarts,
      policySha256: prospectiveWindowPolicySha256(window) });
  }
  if (window.schemaVersion === 7) {
    const value = fields(input, ["phase", "initialUrl", "url", "method", "ordinal"]);
    prospectiveWindowTransportTarget(window, { phase: value.phase, initialUrl: value.initialUrl });
    safeUrl(value.url);
    if (value.method !== "GET" || value.ordinal !== 1 || value.url !== ALLTRAILS_DIAGNOSTIC_POLICY.initialUrl)
      fail("AllTrails diagnostic requires one fixed GET without a redirect");
    return freeze({ ...value, groupIndex: null, maximumStarts: 1, policySha256: ALLTRAILS_DIAGNOSTIC_POLICY_SHA256 });
  }
  if (![5, 6, 8, 9, 15].includes(window.schemaVersion) && !isCompletionSourceWindow(window) && !isC265ScopedRenewal(window) && !isPartialSourceSuccessor(window)) return validateProspectiveTransportHop(input);
  const value = fields(input, ["phase", "initialUrl", "url", "method", "ordinal"]);
  const target = prospectiveWindowTransportTarget(window, { phase: value.phase, initialUrl: value.initialUrl }), url = safeUrl(value.url);
  if (value.method !== target.method || !Number.isSafeInteger(value.ordinal) || value.ordinal < 1
    || value.ordinal > target.maximumStarts || !target.allowedRedirectHosts.includes(url.hostname)
    || (value.ordinal === 1 && value.url !== target.initialUrl)) fail("request differs from owning window");
  if (isC325SourceSuccessor(window) && value.initialUrl === C324_DIAGNOSTIC_POLICY.initialUrl) validateC325MicrosoftHop(value);
  if (isC327SourceSuccessor(window) && value.initialUrl === C327_FABFITFUN_REDIRECT.initialUrl) validateC327FabFitFunHop(value);
  return freeze({ ...value, groupIndex: target.groupIndex, maximumStarts: target.maximumStarts,
    policySha256: prospectiveWindowPolicySha256(window), executionAuthority: false });
}

// Fixed pilot-only targets; no integration retries or completion source authority survive.
export const C267_FINITE_TRANSPORT_POLICY = freeze({ ...PROSPECTIVE_TRANSPORT_POLICY,
  schemaVersion: 8, type: "post-c265-finite-two-record-pilot-transport-policy",
  capacityPolicySha256: A6_C265_FINITE_CAPACITY_SHA256,
  phaseMaxima: { integration: 0, registrationOnePay: 2, registrationPayPal: 2, anchor: 4, scoped: 4, scopedGroups: [2, 2] },
  targets: PROSPECTIVE_TRANSPORT_POLICY.targets.filter(target => target.phase !== "integration"),
});
export const C267_FINITE_TRANSPORT_POLICY_SHA256 = digest(canonical(C267_FINITE_TRANSPORT_POLICY));
