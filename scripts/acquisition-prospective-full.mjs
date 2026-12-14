// Inactive original FULL adapter. Production issuance is held independently of TEST fields.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bindProspectiveCapture, testProspectiveConfiguration } from "./acquisition-prospective-integration.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS, validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { installSharedAdmittedTransportGuard } from "./acquisition-accounted-consumers.mjs";
import { readC341AdoptedProgramme } from "./freshness-k1-pilot-purpose.mjs";
export const RECORDED_PROSPECTIVE_FULL_ADOPTIONS = Object.freeze([]);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = "runtime-package-manifest-v19.1.json";
const NATIVE_VERIFIER_SHA256 = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const refuse = message => { throw Object.assign(new Error("prospective FULL: " + message), { code: "ACQUISITION_WINDOW_REFUSED" }); };
const IMPLEMENTATION_PINS = Object.freeze({
  "scripts/freshness-k1-pilot-purpose.mjs": { algorithm: "sha256", encoding: "hex", digest: "07511d58245cb03e1b6e7c1e95e295ec7a6c6b3df9765258b0c402dc617b276a" },
  "scripts/acquisition-c326-fabfitfun-diagnostic-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "e6f9ee2b0748617ffde059a8f0377e8bef216bb775d3d1e3f56c0221fbeb7b2b" },
  "scripts/acquisition-c324-fifth-redirect-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "e19f11d76eafaf7d4466b11171ad1f9de856d57266bfead4a7d153a4178fb8d4" },
  "scripts/acquisition-c323-source-successor-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "0c96a79a8f7f371046aac9853b50a27ed8dcf8e86a7514f7cfe15f6a443375d9" },
  "scripts/acquisition-microsoft-diagnostic-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "20fada316586ae35902944811466411a30d1f5190c5280ab142298db327f7f70" },
  "scripts/freshness-scoped-accounting-preload.mjs": { algorithm: "sha256", encoding: "hex", digest: "fc4f4bdea33c90a2276b08b6aa0f43e007f24ef4222a9cc572061ef76e296cb6" },
  "scripts/catalog-census-acquisition-policy-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "09e107bb2078fd2d56b04290caf11feb4bac5ccbaedc36cbf2ce35c3e268a39f" },
  "scripts/acquisition-prospective-scoped.mjs": { algorithm: "sha256", encoding: "hex", digest: "66f0e9b9398609c12ec66e537cebf302ac2b61ce7378d076a4bdad3c384dcab6" },
  "scripts/a6-authority-cli.mjs": { algorithm: "sha256", encoding: "hex", digest: "218974b7d25eefc459dbfb1be680755b30a35aaaa92ce27cd647b118159e3ea6" },
  "scripts/a6-authority-issuance.mjs": { algorithm: "sha256", encoding: "hex", digest: "28628b8caf285d703212f13701ea7a5e83a36ddde9e09a59cd36673c31040adf" },
  "scripts/a6-authority-revocation-floor.mjs": { algorithm: "sha256", encoding: "hex", digest: "d2c26cce22abfe02e0e2c34c8640f49c101defff876d04761dbfb751ffa28ee0" },
  "scripts/a6-bounded-watcher-admission.mjs": { algorithm: "sha256", encoding: "hex", digest: "b3d01a942d1cf9a6782a82b5b3edf0b9e99a74409a9c0e43bcc1b0f1575e4d32" },
  "scripts/a6-standing-credential.mjs": { algorithm: "sha256", encoding: "hex", digest: "0d81fb2411bd2a3668e9ac15847bfa9483f82cf6fd5615f2d6064dd69fa98500" },
  "scripts/a6-standing-policy-issuance.mjs": { algorithm: "sha256", encoding: "hex", digest: "3fbcbe1f3e40e21481aa45a7e93eda40a3f5f710519bc8cbf35eaff309914c7a" },
  "scripts/acquisition-alltrails-diagnostic-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "f75e8e2f6e6e4631c4d1b91f974acada741c1e98ecd164863de269c35d6c553f" },
  "scripts/acquisition-barkbox-diagnostic-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "690db26705761f30d93db2ff9aaf0868df0ab8895849c69209a0338638dc1a27" },
  "scripts/acquisition-cancellation-completion-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "9a9b9293ee15ce24304a969edd2d4f85700e3ec737a4c05b64f1a62a1e37ecd9" },
  "scripts/prospective-cancellation-refresh.mjs": { algorithm: "sha256", encoding: "hex", digest: "b0222e9975e79e963bdcde3160a33fdef744c945e9d9d8fea4f4642efe86d20f" },
  "scripts/acquisition-accounted-consumers.mjs": { algorithm: "sha256", encoding: "hex", digest: "8847573b8c354a4cce26d6317314c5d36509b5f413ceb7be95ddf856fe25bf34" },
  "scripts/acquisition-approved-extension.mjs": { algorithm: "sha256", encoding: "hex", digest: "cc02e9c12d4b2a688408ecd930d3c2e6e545d1b81c17db7e41277d499696829f" },
  "scripts/acquisition-freshness-reservation.mjs": { algorithm: "sha256", encoding: "hex", digest: "8719b04013577d2df56520d3633750ee9a5500522761529ab9fa5a6621e9da52" },
  "scripts/acquisition-grant-ledger.mjs": { algorithm: "sha256", encoding: "hex", digest: "a98db0d5b12705b5a6a5e4cbbfd1844ed9ad0b6e4431d0f88b1bf5c41d5cc2b2" },
  "scripts/acquisition-prospective-body.mjs": { algorithm: "sha256", encoding: "hex", digest: "dcfbd69aa45ea965e4b2717bab6783ff9b42b9801cdfdb1f8922a01e632b062f" },
  "scripts/acquisition-c265-renewal-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "210e58be668ea47e5a7e87afed0414fdf961c84dd39b4ee4cb773ca6d3563e15" },
  "scripts/cancellation-source-renewal.mjs": { algorithm: "sha256", encoding: "hex", digest: "f625debb79a1391b0837d2aa1402f7a80a40f4e1be58d57769fd33a2166c9cff" },
  "scripts/acquisition-prospective-integration.mjs": { algorithm: "sha256", encoding: "hex", digest: "bacf4c22e73cdc976f6d96eed1a4df9c5133b1fc3d79279e897f3281c901a1ab" },
  "scripts/acquisition-prospective-registration.mjs": { algorithm: "sha256", encoding: "hex", digest: "e46ce96ea092984cdfe09c8c78d84635295c8555e0244abc74e2922141ebd2ea" },
  "scripts/acquisition-prospective-transport-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "8c652d10568433fb934fe0167f6e42a082f3e7ab4c400843794f1ca84b08438d" },
  "scripts/acquisition-prospective-window.mjs": { algorithm: "sha256", encoding: "hex", digest: "cf639632067b09e452fcb40e46a4cd3ed30f1a1eace46ee7027d8c496f83d835" },
  "scripts/bounded-dispatch-proof.mjs": { algorithm: "sha256", encoding: "hex", digest: "e17cb50a35290cb9fc28ed2f25a817cd08c6be60313ab03fc10388fba7dbc319" },
  "scripts/bounded-pilot-entry.mjs": { algorithm: "sha256", encoding: "hex", digest: "e016deda6d1eef5abd38589f151158919692dcc590e4ade9c8df45fc1b9ad263" },
  "scripts/bounded-scoped-provenance.mjs": { algorithm: "sha256", encoding: "hex", digest: "5f54ed91e027722277da27c4a8833009ed1748541e12a484a85ce18f5f9af0fd" },
  "scripts/bounded-scoped-selector-execution.mjs": { algorithm: "sha256", encoding: "hex", digest: "e87247fe2e4de40bcbe047db53b66c6f82d2bc19e359e285c1f32d15de55afbf" },
  "scripts/bounded-scoped-selector-result.mjs": { algorithm: "sha256", encoding: "hex", digest: "45c0b8a72fb32f1cd52f8b57d67037b297efe013decedf137d4b5650ad03f347" },
  "scripts/catalog-cancellation-link-audit.mjs": { algorithm: "sha256", encoding: "hex", digest: "a70f06d74df79d1c7378134e73bfda0a082c318de42a7295173235ae86818d40" },
  "scripts/catalog-census-finite-pilot-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "4411b734b8ce0777a918246edc76fbe46f372b6172a2e57b7ddbf716cd5c6f03" },
  "scripts/catalog-census-freshness-policy-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "9f001b2ac5162ea9e91864408b168f154e3974a37dfce4e5c937153a3fc78403" },
  "scripts/catalog-census-github-closeout-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "d72d95d6c97d2dec8aa5f16f40f9dc02fa871be8a661424fc0d642af2943221d" },
  "scripts/catalog-census-material-bonus-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "d684d481848936a9b3533ff0d988ec44c4ae853d2828de15da07a29b4c676f79" },
  "scripts/catalog-census-published-refresh-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "41c200be1a7db0e7f72c469df49f3528eae78c3cee3d3b0280f94a5825687616" },
  "scripts/catalog-census-refresh-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "bce59ecb9e5646da687b275dce11a446acc7e983160ec9a2db435359b0333525" },
  "scripts/catalog-census-source-refresh-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "5ab9c01e9cef88873b7d990884aa6214e151e0e9688c3ffef2c0f6477e0ae64d" },
  "scripts/catalog-consolidated-bonus-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "0bc2fbec6000cc70b34f45e8aba31f88dc9638d215be2fb07c1cd4641e3aa39b" },
  "scripts/catalog-decision-record-values.mjs": { algorithm: "sha256", encoding: "hex", digest: "82bf34f56b00e3d5bec7418f48a66ed32c0e07b3cbaedafa0d3494689cd58620" },
  "scripts/catalog-full-owned-bonus-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "cfef4eda1bace973bb13c7d2e7f5274c603b3d6b98d498d11fab22a7bd1acec1" },
  "scripts/catalog-maintenance-adapter-contracts.mjs": { algorithm: "sha256", encoding: "hex", digest: "6a91d3a2b2876ecf471cbd34912167f9f51a46d9a5325d9a5ec4c0336d467e73" },
  "scripts/catalog-maintenance-authority-modes.mjs": { algorithm: "sha256", encoding: "hex", digest: "7c2eafa156d51f77ba205f0b9edd7dd3ce7a48a283b46c8cb399d5d51b8dd8ac" },
  "scripts/catalog-next-bonus-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "a79ba914cec4958398f2aa047aa94ca26d18f2d799d05c5b183077a89ba209da" },
  "scripts/catalog-non-ast-inventory.mjs": { algorithm: "sha256", encoding: "hex", digest: "750cef6ec6a79fa86897635feba53d48592bed9087bced381111d841908c2dee" },
  "scripts/catalog-non-external-maintenance-proof.mjs": { algorithm: "sha256", encoding: "hex", digest: "8f0b369bb505d565f93aacc9bf07f843848f6f1fd343779e3d4fed5b1cc50820" },
  "scripts/catalog-non-external-maintenance.mjs": { algorithm: "sha256", encoding: "hex", digest: "8072f8d12179dc7c2c2f4d2142ab04591426854e7b666d7454eadf5fff658316" },
  "scripts/catalog-record-census.mjs": { algorithm: "sha256", encoding: "hex", digest: "f0d291440f0806d412261b9b8409b2615cf5812e37b9145499c4914596b7a3b1" },
  "scripts/catalog-record-evidence.mjs": { algorithm: "sha256", encoding: "hex", digest: "729b751694cce93add0458c46228847bea38bbffc31afd6f76230484874244f6" },
  "scripts/catalog-record-maintenance-reclassification.mjs": { algorithm: "sha256", encoding: "hex", digest: "718b3503a6863718d565129a6ad87119cbfa8b99e0fe19805734909b543e1163" },
  "scripts/catalog-record-material-refresh-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "1e6e4ccb2b9b03dadc1900572b9e40d5fe78b0018f818a9fe6e26c251fc75685" },
  "scripts/catalog-record-proposed-records.mjs": { algorithm: "sha256", encoding: "hex", digest: "bfb0003f6eabb5f101844b1cdb4027719e85a9407f2b3c4057da4834442e6323" },
  "scripts/catalog-record-receipt-bridge.mjs": { algorithm: "sha256", encoding: "hex", digest: "31a4cfd744163ecf9ab45856aa5b4358c4751e25a3ada461310e82e48f09412c" },
  "scripts/catalog-record-refresh-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "f47b1f8428e40479970ddfcb0723078601e55df7907add2c948508f6ed230300" },
  "scripts/catalog-record-supersession.mjs": { algorithm: "sha256", encoding: "hex", digest: "dd55417d58b50f6ad7c8b8a2ca29e41a51438bb83493695db8d5d13db25ce2ef" },
  "scripts/catalog-record-value-extractors.mjs": { algorithm: "sha256", encoding: "hex", digest: "3aeecd09586b6ea6ca1c7bb4c74a07b27dfd486aec2347a3b0e7f53d29bd193d" },
  "scripts/catalog-record-watch-manifest.mjs": { algorithm: "sha256", encoding: "hex", digest: "fecf8fb183b7a4b71e926d86564d46aaa3f45269c4193bc45fcdc01c1a052bc6" },
  "scripts/catalog-record-watch-plan.mjs": { algorithm: "sha256", encoding: "hex", digest: "a86583e89fc3b030e6cb3a266933a820766e430bb0a315a8c5e51c68a3f9482b" },
  "scripts/catalog-refresh-grant-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "f74387624e7ef910f6da68d93734a25a1e90a87d88471aadab097ac41cc276b5" },
  "scripts/catalog-reservation-points-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "bfa7715dee365c35d829b021f6b87e7e83916b6e2422bd83981ca8caaef54eed" },
  "scripts/catalog-rewards-evidence-audit.mjs": { algorithm: "sha256", encoding: "hex", digest: "b1ba331a17a97638e55e2b726d79e1eae1197fa5fda1c39e6e3b2528f0529293" },
  "scripts/catalog-rewards-evidence-security.mjs": { algorithm: "sha256", encoding: "hex", digest: "96953b4491ab2d462487414bbd095a818acfd311863c9cc64fcd9e4be3483396" },
  "scripts/catalog-rotating-record-selector.mjs": { algorithm: "sha256", encoding: "hex", digest: "6d848e6d2e200d5de7f481366a42a7fc039eba2d3d8a2d7f2282582147d78acf" },
  "scripts/catalog-semantic-table-registry.mjs": { algorithm: "sha256", encoding: "hex", digest: "632cf8c4cfff6fb571937e85a29d0455e2fd90aaf7348abcd5b7d78c979fc132" },
  "scripts/catalog-standing-policy.mjs": { algorithm: "sha256", encoding: "hex", digest: "65c700717e54ba4cd47b3109493de133f187819a0916dca744656195df9bcd21" },
  "scripts/catalog-standing-release.mjs": { algorithm: "sha256", encoding: "hex", digest: "6eae077478a36076f6413774e0e5b9d4715d435b6ecdb062e71a21b35007600f" },
  "scripts/catalog-supersession-authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "6770a54a5c5b9971895098c58058e5665b5c9fbfb80548a187285fcde938707f" },
  "scripts/catalog-surface-census.mjs": { algorithm: "sha256", encoding: "hex", digest: "9b4b6e7a178557f07b3f8a4efd6b64b51ac020601bfe7aced69c2ad94064eaeb" },
  "scripts/catalog-surface-discovery.mjs": { algorithm: "sha256", encoding: "hex", digest: "522be94e7b5d5bc0f8ca71bebbe12032dad24e11d8a054d112ac1ea49e6c100b" },
  "scripts/catalog-surface-inventory.mjs": { algorithm: "sha256", encoding: "hex", digest: "68cc73d66f884a7f290e1601cd610fb9dd6833ab3ebabb8cdce2d976892b9bd0" },
  "scripts/catalog-typed-record-adapters.mjs": { algorithm: "sha256", encoding: "hex", digest: "243a4fa744e290c769351562240ec2f5137763f065e6fa34c39cb800ff6e1fa2" },
  "scripts/executable-runtime-inputs.mjs": { algorithm: "sha256", encoding: "hex", digest: "006c219e4e09cf8ae5f70d00661350b99fe7f22a83951a8b16455f41afc6700b" },
  "scripts/disposable-governed-tuple.mjs": { algorithm: "sha256", encoding: "hex", digest: "90e51a092874f73199092430febb7a6734946a2939820ed3aae397aed205b172" },
  "scripts/freshness-anchor-launcher.mjs": { algorithm: "sha256", encoding: "hex", digest: "9af5b3e79a8b28f41d02ab6a1cae9723241204439abaa890f9560c3f59afed48" },
  "scripts/freshness-budget-ledger.mjs": { algorithm: "sha256", encoding: "hex", digest: "e82d92bef1685eea5a0f60c7a8ef60a7c03e7137b126326abec38e41f75f4d4a" },
  "scripts/freshness-calendar-owner.mjs": { algorithm: "sha256", encoding: "hex", digest: "e2659716735ec489bde2a589b8fe512167d9b0887f21b4daca8881ef740c1cf8" },
  "scripts/freshness-counted-inventory.mjs": { algorithm: "sha256", encoding: "hex", digest: "8b950fe9ee072d13bdfa81ba598c90bc951e069bce2e8b9122d9c324277f591a" },
  "scripts/freshness-current341-historical-basis.mjs": { algorithm: "sha256", encoding: "hex", digest: "103aaea1ca7f3df5f7a3325d6b74358cb1f2b9ae441e713664e1299543b950ed" },
  "scripts/freshness-current341-preparation-consumption.mjs": { algorithm: "sha256", encoding: "hex", digest: "bb421fd20830ad57025d5c01d04d32a7a9c6da13422bdf5a0d58e08b4a87cded" },
  "scripts/freshness-cycle-acceptance.mjs": { algorithm: "sha256", encoding: "hex", digest: "ab57d006f2ca75c487bca30d37fe3eae3586e9110ee0e1da0c432a9f79f40a21" },
  "scripts/freshness-daily-cycle.mjs": { algorithm: "sha256", encoding: "hex", digest: "1d4573d80a5543a58c84359a009dbd0c81e6a7d3e1a7bd276464b82c6e41c8a8" },
  "scripts/freshness-exact-tuple.mjs": { algorithm: "sha256", encoding: "hex", digest: "f69ce59819b22c8854b5d37e388102d7674ebdb169a23d4c9a48d7f15ff35d76" },
  "scripts/freshness-notification-outbox.mjs": { algorithm: "sha256", encoding: "hex", digest: "1a7898c22de3b096e6a3c19bda111e5916c31855176a4449aa2848339777fd8a" },
  "scripts/native/freshness-k1-supervisor.jxa.js": { algorithm: "sha256", encoding: "hex", digest: "1cea23bc95c84f2fb4ea74dba06a6b2cf8fc4ba40ac7b1670595e666399dcd9f" },
  "scripts/freshness-k1-presence.mjs": { algorithm: "sha256", encoding: "hex", digest: "a7813d05bdb021343017858254829e125e583965229f40000c595bb5f409f8b6" },
  "scripts/freshness-pilot-anchor-build.mjs": { algorithm: "sha256", encoding: "hex", digest: "ad503e959623553ffab7bb17544c7e792e1c024144642da2780400dee77965c2" },
  "scripts/freshness-pilot-anchor-renewal.mjs": { algorithm: "sha256", encoding: "hex", digest: "2b89d30aa544a225f2122cd6ad2f15db0452bfc68a65b1e831aeb2a0f31baa75" },
  "scripts/freshness-pilot-bootstrap.mjs": { algorithm: "sha256", encoding: "hex", digest: "21f864862e97dbd090d35b5c5323b178c8ee405f24a983ee32be3b223483ee1e" },
  "scripts/freshness-pilot-readonly-snapshot.mjs": { algorithm: "sha256", encoding: "hex", digest: "162a1cdd59b23f68e9a269bb9a7d4888d1f01d549f690e9bfd366c00c553e5bf" },
  "scripts/freshness-k1-full-starts.mjs": { algorithm: "sha256", encoding: "hex", digest: "2449145213438690256bd1231333441578efff3386cc2812a3139b104f788838" },
  "scripts/freshness-k1-retained-recovery.mjs": { algorithm: "sha256", encoding: "hex", digest: "d24d531159d0dc59cefeefc11a336c510db87ee4b7a475e68d092ffb6a264dc9" },
  "scripts/freshness-pilot-day-state.mjs": { algorithm: "sha256", encoding: "hex", digest: "bc2a56adbdb72fb4ea9cf9f64455c9f97ce9a7d839da7e3d5ff133ff12cea6cb" },
  "scripts/freshness-pilot-environment-loader.mjs": { algorithm: "sha256", encoding: "hex", digest: "0dc7ea9c10eef390706acbb727a1ca853073311b852c29cb0e0cffa62c96db98" },
  "scripts/freshness-pilot-environment.mjs": { algorithm: "sha256", encoding: "hex", digest: "e6e0732d8ce165612d92f24ab3d100aacfddeae890f435a766a91534296614c6" },
  "scripts/freshness-pilot-plan-projection.mjs": { algorithm: "sha256", encoding: "hex", digest: "61c68f8541065b5918c16848048664d7d77a3b5ddc4b7c401eb79886c7125dd0" },
  "scripts/freshness-pilot-preclaim-readiness.mjs": { algorithm: "sha256", encoding: "hex", digest: "11f69a096b35bee1401267da863c2450d35477bcaa89f60aaa7c5f97c3e49231" },
  "scripts/freshness-pilot-proof-spec.mjs": { algorithm: "sha256", encoding: "hex", digest: "f1110e1a2c2df016a2612925eddd06249cebd2855e607288d8442998b55c9f86" },
  "scripts/freshness-pilot-protected-context.mjs": { algorithm: "sha256", encoding: "hex", digest: "261b8cbd07d92d01f7193fef6b3358f445401f9d590bd43fcc5822c965a275d9" },
  "scripts/freshness-pilot-state-root-command.mjs": { algorithm: "sha256", encoding: "hex", digest: "a3a33ede2e20f39b17ee7f81c3f4d8c416a400ff0436a95d67a7c7c0d4840ff5" },
  "scripts/freshness-pilot-window-zero-anchor.mjs": { algorithm: "sha256", encoding: "hex", digest: "06e15b4825f169a698aa7ef9dc687071ea01de5281c820b396859a6047814e0c" },
  "scripts/freshness-pilot-window-zero-permit.mjs": { algorithm: "sha256", encoding: "hex", digest: "d4465351ce326bdd0e38f6df4b45678d9a75200d3f95462d2bc9af4bcf1767e4" },
  "scripts/freshness-pilot-record-release.mjs": { algorithm: "sha256", encoding: "hex", digest: "29da94cb9bfc696ca720660bf3c86113b70f6486feb7b9cea63afe3bec48293b" },
  "scripts/freshness-pilot-registration-source.mjs": { algorithm: "sha256", encoding: "hex", digest: "4b4fc408edb2ef965e003aa4d55c8554b906c33667741542b44c8056b61c8d33" },
  "scripts/freshness-pilot-state-root.mjs": { algorithm: "sha256", encoding: "hex", digest: "8e8a74a96dc8dc369880d6078f022eac34765497e41e55712fb7477e16701634" },
  "scripts/freshness-record-judge-delegation.mjs": { algorithm: "sha256", encoding: "hex", digest: "d7c2761f5c4f9283d2d64a35fd7be7446192006b4305f92c5b6aff00d2b0de72" },
  "scripts/freshness-record-signing-reservation.mjs": { algorithm: "sha256", encoding: "hex", digest: "dcf5e7af17d1bc863ba4820d2c01924b9457adcfa0ef249f68dc1731b24e3b76" },
  "scripts/freshness-scoped-admission.mjs": { algorithm: "sha256", encoding: "hex", digest: "c0a806a0ee097b357b4e312d09bdd0efa8e516c742392c5f97a1fa7a37fdbd65" },
  "scripts/freshness-scoped-authority-evidence.mjs": { algorithm: "sha256", encoding: "hex", digest: "ee6d7f6cfbd74d0349ac15d55c9d8d5412d66074d03dcb175e10527a45c446b2" },
  "scripts/freshness-scoped-occurrence.mjs": { algorithm: "sha256", encoding: "hex", digest: "ea23ef5670b085d45fd0bc808de454548bf28c40445d54639bd3ed49c0c73082" },
  "scripts/freshness-state-locks.mjs": { algorithm: "sha256", encoding: "hex", digest: "75bcbdb4fd928e053c2b603cd5f83c2b77abaddf6dcb9f4726fd458b23c05e56" },
  "scripts/frozen-pilot-application.mjs": { algorithm: "sha256", encoding: "hex", digest: "fa5ecaeaae57856184fd079effb3755f8aeeb5ee88490bea7977cd4009e0f595" },
  "scripts/generate-rewards-evidence-receipt.mjs": { algorithm: "sha256", encoding: "hex", digest: "111fc2f45916eed72fb79a5f7d611d4cfd12c88a6c31f9c9c9cb7374c18c6cbc" },
  "scripts/native-reviewed-candidate-custody.mjs": { algorithm: "sha256", encoding: "hex", digest: "5642889301e076513b20468de22113b8b6c4a1e987a00ceef150da9e2777b3bf" },
  "scripts/option-b-current-inventory-operational.mjs": { algorithm: "sha256", encoding: "hex", digest: "0745a546f1ff39b07720d5af149661844a0fbf5ac4021cf4b898b065f085b426" },
  "scripts/option-b-installation-contract.mjs": { algorithm: "sha256", encoding: "hex", digest: "931beb49cc73ab46ecad8d1259c25cae4d1227a08a8b5a99e03a2ac9e121300f" },
  "scripts/option-b-pilot-package-successor.mjs": { algorithm: "sha256", encoding: "hex", digest: "40b76915b838d37cec055b426f78cbe984ce3af01d2b865aad059699e003ea43" },
  "scripts/option-b-pilot-package.mjs": { algorithm: "sha256", encoding: "hex", digest: "9ac63fb4223ace8a30a9d171e180044f33282feee5a3808f4f021a9e32ea70bb" },
  "scripts/option-b-protected-selection.mjs": { algorithm: "sha256", encoding: "hex", digest: "129f2d279f8ea300f6a0f6aa659191e13717a33f95449d0914e95466240a4863" },
  "scripts/prepare-freshness-runtime.mjs": { algorithm: "sha256", encoding: "hex", digest: "641a3c221aa7814d41e6260ac7d3ead105d48bfc8829504457a33a860105b169" },
  "scripts/record-proof-native-verifier.mjs": { algorithm: "sha256", encoding: "hex", digest: "14339db4d8e10d893accb78e5534d480353a04103b04dc73f060e309c58b2319" },
  "scripts/rewards-evidence-accounted-acquisition.mjs": { algorithm: "sha256", encoding: "hex", digest: "f979155d4adab0f7a58989c1c8b56ec8c599385fb155007dfb2db2aff79be06f" },
  "scripts/rewards-evidence-audit-run.mjs": { algorithm: "sha256", encoding: "hex", digest: "8eee191e4508fc8f1d00bafe1d05cb623611fcf044d0a0457a06ec9e3410f193" },
  "scripts/rewards-evidence-execution.mjs": { algorithm: "sha256", encoding: "hex", digest: "300a4885379788be5160c9ae9af74546e02343482c5a7fdb95f08d7ff6677abe" },
  "scripts/rewards-evidence-history-store.mjs": { algorithm: "sha256", encoding: "hex", digest: "07a99613ac45c77ccff6a881b6da065ce4db07d28d7513ac3dfbdbd8bddb3f43" },
  "scripts/rewards-evidence-reconciliation-classification.mjs": { algorithm: "sha256", encoding: "hex", digest: "cdc6a3d6e4e03c9e4a63712bcd56d107dcfb3a73452b26ef2c4bafb55557bde8" },
  "scripts/rewards-evidence-reconciliation-validation.mjs": { algorithm: "sha256", encoding: "hex", digest: "8ffb1dfd1ff73e683c89c0b2bd19c3c270a98928cb369f9d9cf59ef06a87fd37" },
  "scripts/rewards-evidence-reconciliation.mjs": { algorithm: "sha256", encoding: "hex", digest: "2e820182d24901a16875242e33a9ef5f579772c834f51fbe7a63655455e3fe28" },
  "scripts/rewards-evidence-target-context.mjs": { algorithm: "sha256", encoding: "hex", digest: "19fbe6012ce74bf472f41b77895f6d52db245ef10519f112698381d7d6e5ff04" },
  "scripts/rewards-native-binding-reconciliation.mjs": { algorithm: "sha256", encoding: "hex", digest: "69c6fcf8d7ab7877eca351e7dcd907ee83422f913766e750c02ec3aca185195c" },
  "scripts/rewards-native-extract-preparation.mjs": { algorithm: "sha256", encoding: "hex", digest: "f81637c19d9b4115d6518a9bb1bdc09144cd48bb39da581919b7b53612c6e923" },
  "scripts/rewards-native-record-consumer-compiler.mjs": { algorithm: "sha256", encoding: "hex", digest: "c01c87720eb3d147c71732724594f3d1870d8446173bc0ad7dfbd12e3d42a708" },
  "scripts/rewards-record-consumer-preparation.mjs": { algorithm: "sha256", encoding: "hex", digest: "fe75b06f89b0f2ee40bd3024c1ab9c1a820baad8a9526c525d6f8b329caf1c02" },
  "scripts/runtime-patches/bounded-executable.patch": { algorithm: "sha256", encoding: "hex", digest: "406b92cd96e0479c0b335e1b8fea75ea11cd3806c576acee0c9c7f5911f1dafa" },
  "scripts/runtime-patches/bounded-executable/authorization.mjs": { algorithm: "sha256", encoding: "hex", digest: "782e29cbc38abec76a7bc14a03e4d53a10ece2f4a398f13e0d8a65fd76d5367e" },
  "scripts/runtime-patches/bounded-executable/campaign.mjs": { algorithm: "sha256", encoding: "hex", digest: "7b3389697d7cc46e0b2eda30f3c81dea04f0745c1db84b0035d99c7bad3a2201" },
  "scripts/runtime-patches/bounded-executable/offline-network.mjs": { algorithm: "sha256", encoding: "hex", digest: "fe94427507ea1d0b333666605a68ad9622e5e273c178c215b73e4a4852a45cf7" },
  "scripts/runtime-patches/bounded-executable/revocation-floor.mjs": { algorithm: "sha256", encoding: "hex", digest: "a91482aea15c9a4402ece6f1651e0a6825db7e3695cf31ea44688b01d7417130" },
  "scripts/runtime-patches/bounded-pilot.patch": { algorithm: "sha256", encoding: "hex", digest: "89d662cf024ab193a3c6b7e0eefcee0f2b0d72e4c31d344f04157321cd7c0e8c" },
  "scripts/runtime-patches/diagnostic-bounds.patch": { algorithm: "sha256", encoding: "hex", digest: "ddde408904b601fa767b48b32fa8391a3ab45d9c13347d0b6ef4b18b64ca8b5a" },
  "scripts/runtime-patches/diagnostic-bounds.pins.json": { algorithm: "sha256", encoding: "hex", digest: "09563a3ac4809af7edf25d2d7fd1b02b0dcf1c8a9442d43a36217b66cfe58560" },
  "scripts/freshness-k1-native-source-context.mjs": { algorithm: "sha256", encoding: "hex", digest: "982b77692d27157b312995d8576d4063250fc13f0eb4c61274a5a40180d250b8" },
  "scripts/freshness-k1-production-full-package.mjs": { algorithm: "sha256", encoding: "hex", digest: "291c0983a657f8dfedc97d4d7f04daf8f9b30435377695ef8f756d3067ea451d" },
  "scripts/runtime-patches/full-window-run.mjs": { algorithm: "sha256", encoding: "hex", digest: "75d302c96830fe006075ec5ec8af67acf0f9af4e402e27b7dff8ff0c10ed688e" },
  "scripts/runtime-patches/full-window-run.pins.json": { algorithm: "sha256", encoding: "hex", digest: "7803ead3424bd35e3e88c7486b7090583a2a73cd225f6a529d67b99fb0892b41" },
  "scripts/runtime-patches/pilot-anchor-capture.mjs": { algorithm: "sha256", encoding: "hex", digest: "f8abe30a79945af1289aecb773fcf7c8a3f960837fdee34e6bd3c8397cf5adef" },
  "scripts/runtime-patches/pilot-anchor-capture.patch": { algorithm: "sha256", encoding: "hex", digest: "14cebb56d798bd8b139e49854e37e657052d62e314a5ce87af7900ea69673dbd" },
  "scripts/runtime-patches/pilot-anchor-capture.pins.json": { algorithm: "sha256", encoding: "hex", digest: "f5ae1b287f3aee59461289b1ca75630ee87fe074cf65eb47786adad13f244fcd" },
  "scripts/runtime-patches/pilot-anchor/cohort-manifest.mjs": { algorithm: "sha256", encoding: "hex", digest: "019550c4aec48077820f3c9f83256bd5d41bc0011c4db03432047d7efc9c9752" },
  "scripts/runtime-patches/pilot-anchor/renewal-input-plan.mjs": { algorithm: "sha256", encoding: "hex", digest: "babc0e5d5e45b338fde6395d18db611a5c7c7d72e0574a2aa16ed0dd46f337fc" },
  "scripts/runtime-patches/record-proof-rendered.mjs": { algorithm: "sha256", encoding: "hex", digest: "d33a864479eabc37e9aa3a37ad3f22642fcbd9fff0a085f68634750a60b0151d" },
  "scripts/runtime-patches/record-proof-rendered.patch": { algorithm: "sha256", encoding: "hex", digest: "0a30e3c3f5bde3b6fac00dfcc8640f70b2fcec5a670d78e3e84ab0d9c4f5b8ff" },
  "scripts/runtime-patches/record-proof-rendered.pins.json": { algorithm: "sha256", encoding: "hex", digest: "feaf651dda65f24ad50448f716da00b9687760d4ec912ed7e0a5a04e37fe0e6b" },
  "scripts/runtime-patches/source-visible-html-layer.mjs": { algorithm: "sha256", encoding: "hex", digest: "48c5fb377578ffdc90bac808ea467de672e2b45b18f0ae4f3851258129457180" },
  "scripts/runtime-patches/source-visible-html.closure.json": { algorithm: "sha256", encoding: "hex", digest: "82c88c4a1ac87773159ef74a06e8b0889b2be95962abe4e502a522cd8d883917" },
  "scripts/runtime-patches/source-visible-html.mjs": { algorithm: "sha256", encoding: "hex", digest: "6f6ea327d95bd10e3f0da1fe11fcdfb47b43dca9515c0c023057d8a27ed7be29" },
  "scripts/runtime-patches/source-visible-html.patch": { algorithm: "sha256", encoding: "hex", digest: "07ef86e404da49f129d74d9cd47ca95a8b7468c581321b6d7b1d41352dcc073a" },
  "scripts/runtime-patches/source-visible-html.pins.json": { algorithm: "sha256", encoding: "hex", digest: "b81d7b8094dc144dcda72fae9a05ebc055eb6c717fc828be4ff9e2638c9942a8" },
  "scripts/scan-generated-content.mjs": { algorithm: "sha256", encoding: "hex", digest: "c3bfb8a82ad1f664808a8283e0a7ae0c57af396eb48e4bf3712095fdc04e162f" },
  "scripts/test-helpers/a6-standing-test-signer.mjs": { algorithm: "sha256", encoding: "hex", digest: "9ad08ecd6457bbf65329d6dfb8a232c5309e303a0278468196ef7a47dc0f367f" },
  "scripts/test-helpers/current341-test-derivative.mjs": { algorithm: "sha256", encoding: "hex", digest: "f9140b068bc9afa1cc9df103db0b7578d09bf24dc39296691d242f4f7693ec17" },
  "scripts/test-helpers/current884-accounting-context.mjs": { algorithm: "sha256", encoding: "hex", digest: "072b5d4722d9c24af09eb4a139e64114c83e746931d3008c53425d150910c697" },
  "scripts/test-helpers/current884-anchor-fixture.mjs": { algorithm: "sha256", encoding: "hex", digest: "f7d3d682eced2b4d7707f88c543232ef1764c5edd7e37c7e80ef3e8c180b6851" },
  "scripts/test-helpers/current884-runtime-context.mjs": { algorithm: "sha256", encoding: "hex", digest: "bd1651141fa3d8d26df78d3e755ecb3d90127c25ee4c5fbd8c67a9c5aec02910" },
  "scripts/test-helpers/current884-test-data.mjs": { algorithm: "sha256", encoding: "hex", digest: "8407728939640292504a16706511f73f7b3d7a82ab9603108551848238263f18" },
  "scripts/test-helpers/current884-test-ledger-continuity.mjs": { algorithm: "sha256", encoding: "hex", digest: "c190cc30832e69c0c098104d23ba4d197d4693a27d29daf8b52dc06dac1d458f" },
  "scripts/test-helpers/disposable-native-rewards.mjs": { algorithm: "sha256", encoding: "hex", digest: "49bcd4f697da0e34f008ad3dd33c7c14f1f1893e1a9278fefba100b77851e719" },
  "scripts/test-helpers/governed-pilot-release.mjs": { algorithm: "sha256", encoding: "hex", digest: "6167860fd73d024289b39f619e22b4541c40294f498c49a932c24f5e16fa6a69" },
  "scripts/test-helpers/historical-pilot-inventory.mjs": { algorithm: "sha256", encoding: "hex", digest: "9fa08c537af622b9a638fec99f712183e8985b935887460f801ae65bc479b762" },
  "scripts/test-helpers/provisioned-host-trust.mjs": { algorithm: "sha256", encoding: "hex", digest: "b2958497a6378dbaf03ad04c28d58cd389ad9d3e40ecaf174dc7902a73643ca8" },
  "scripts/test-helpers/scoped-authority-pair.mjs": { algorithm: "sha256", encoding: "hex", digest: "174d8d129e1294a133afc62169de9fe20397aa08521f2bf6e14ea84bc2bd5f1f" },
  "scripts/test-helpers/scoped-qualification-bootstrap.mjs": { algorithm: "sha256", encoding: "hex", digest: "c4888c488cb63ffb4b034d9013feed28565a043016b6f3fc47dcee52e01343d2" },
  "scripts/freshness-capture-liveness-report.mjs": { algorithm: "sha256", encoding: "hex", digest: "57dfc9944a448d2c03882a6ac37bf493fa1067f60c3a33fff189c89b799c4c81" },
  "scripts/freshness-notification-credential.mjs": { algorithm: "sha256", encoding: "hex", digest: "d9a13b2f835ddeb256fb164878726570e5046a9a4e8a9b99bd0eaaa555c18843" },
  "scripts/worker-k1-release-permit.mjs": { algorithm: "sha256", encoding: "hex", digest: "27db0f7ef0f4ed4fe00247dc14127376ba118a5bb0e84f76766f3306287dc331" },
  "scripts/worker-k1-release-provider.mjs": { algorithm: "sha256", encoding: "hex", digest: "5e6fc42d174c34503b16a62c09f071233928d394fafec72a1d57fd1b9fd5e324" },
  "shared/a6ScopedCaptureLiveness.js": { algorithm: "sha256", encoding: "hex", digest: "1b80142f957eaf41fe3b048030791f382161c8bffe34bb19fcc217c1ef777054" },
  "worker/src/routes/catalogControlCaptureLiveness.js": { algorithm: "sha256", encoding: "hex", digest: "32b848598f2599fd6b98e4aa3055f29615722e88a2811310896499e876788927" },
  "shared/a6AuthorityRevocation.js": { algorithm: "sha256", encoding: "hex", digest: "d2eeea6a9dfa4ac08cb95ae65434bf0ce27bb20040b1723d444afdf6ca33e76f" },
  "shared/a6BoundedPilotAuthority.js": { algorithm: "sha256", encoding: "hex", digest: "b70cffbc0d515c0451519a6cae11425eabdcba1a67286e4742156ca118b64c6c" },
  "shared/a6CaptureStandingPolicy.js": { algorithm: "sha256", encoding: "hex", digest: "595e5c667373b0d63d582d8cf9ad81aa69f7c539048c27d503ac72f19bcdcf3c" },
  "shared/a6CompilerAttestation.js": { algorithm: "sha256", encoding: "hex", digest: "e1607ed43aa8af4c4927040d0a9153dc1f419b104bdd74e7e53232ee756dfa72" },
  "shared/a6CompilerDeliveryCapability.js": { algorithm: "sha256", encoding: "hex", digest: "f7227245549358b388ad210f4a855b83e4624286fe2f4ce7329aecc901fcf8a4" },
  "shared/a6FreshnessCapacity.js": { algorithm: "sha256", encoding: "hex", digest: "18f603aab8225805cf194728cc4ab13971ab209688d429875cf5cc1ee7f2577b" },
  "shared/a6PilotAllocation.js": { algorithm: "sha256", encoding: "hex", digest: "05d8ec419088ec8bf12387d347816690a8bca4897ab86679d34d591a85ea9520" },
  "shared/a6PilotInventory.js": { algorithm: "sha256", encoding: "hex", digest: "fb5c20e4b5fe8d76540efeb629cdf3c4deccaaee79114c58e2916612222fb6be" },
  "shared/a6PilotScopes.js": { algorithm: "sha256", encoding: "hex", digest: "7300ebeab288fe518e1879ba1a72ff88b34010dcbf06358576d50e9bb3d9102a" },
  "shared/a6ScopedInventoryBinding.js": { algorithm: "sha256", encoding: "hex", digest: "fedfc4bb8e490dd70d8e5b240a1337b5f45da453d0dfb28fea90f91c2ed7ba4b" },
  "shared/catalogEmailNotice.js": { algorithm: "sha256", encoding: "hex", digest: "76335ac46f755f5479695c039061b466e08e8bd2dc1b31fdca4203430c0f305f" },
  "shared/catalogEnvelopeSignature.js": { algorithm: "sha256", encoding: "hex", digest: "4121e815bdcc48b37f59bdd3ee26f46bc9078b8f5aee5e3d7540e1cc56a69692" },
  "shared/catalogSigningKeys.js": { algorithm: "sha256", encoding: "hex", digest: "f1124009dd273baacfbcfa1656ffd6ebf3f37f2f8624834ee012e9431b806ca1" },
  "shared/catalogValueHash.js": { algorithm: "sha256", encoding: "hex", digest: "a055bf22753ee4c1a2ccde8722b7a2cce8668ad321741213e6656a2aae5575c5" },
  "shared/merchantIdentity.js": { algorithm: "sha256", encoding: "hex", digest: "756dbcb93801662013429a6bef64145765afbd18deb8bb56d5eaef3b8869dfea" },
  "shared/merchantIdentityRules.js": { algorithm: "sha256", encoding: "hex", digest: "9ce34d8bb005ee6be2248d7a6ca4ba2291a3dcbe699cea32315228e0f18701a7" },
  "shared/merchantIdentityRulesBundled.js": { algorithm: "sha256", encoding: "hex", digest: "440e6e5010a3f5199c514009fb5f024b04bc53afa07c750859632d310b526928" },
  "shared/nativeRewardsAuthority.js": { algorithm: "sha256", encoding: "hex", digest: "51872593dea23dd2d5a23118c6722a22614b059db48a1c084790087d532afe5e" },
  "shared/recordAvailability.js": { algorithm: "sha256", encoding: "hex", digest: "da3204b49dcb436528abbf95a4f0862d5cc70d8cfbb0fd8d0629d32683600676" },
  "shared/recordCurrentness.js": { algorithm: "sha256", encoding: "hex", digest: "fd9f85c55655292dcc698026dbc0808ccd8b0c626131015553389f1785a55798" },
  "shared/recordCurrentnessRuntime.js": { algorithm: "sha256", encoding: "hex", digest: "604905c1a856ce5baaaeb860538b0c6edb8ad2528ee3c0a6520dc5a474ffbf56" },
  "shared/restrictedRewardPrograms.js": { algorithm: "sha256", encoding: "hex", digest: "83f39e0e07404c1f9d7387a8159e6141b657f83e471a931d048c40bc5740d544" },
  "shared/rewardsCompilerInventoryBinding.js": { algorithm: "sha256", encoding: "hex", digest: "911b8e33287d8f70132a677a99cffd82081adcb035d632d51e022bc924158e5d" },
  "shared/rewardsRecordCapability.js": { algorithm: "sha256", encoding: "hex", digest: "5c1a9832847ef54d9a3bd6371c33867b1c80794850b7ffc476a392cc70cc7f7a" },
  "shared/rewardsRecordIdentity.js": { algorithm: "sha256", encoding: "hex", digest: "31d42a38e48e9c332b23e27f8ae4dca31d4ce287ca5c8ab5ba5399c5849bdb80" },
  "shared/rewardsRecordInventory.js": { algorithm: "sha256", encoding: "hex", digest: "0d8146d1371a084f06ad5307c38f4ea8638879f779ed565037e2c40a97bf4ad0" },
  "shared/rewardsRecordInventoryContracts.js": { algorithm: "sha256", encoding: "hex", digest: "4819b2d725259f0c0ee8905beb405fc7c07922c1df3fb6e4a20d055ceb7db834" },
  "src/modules/cardProductIdentity.js": { algorithm: "sha256", encoding: "hex", digest: "c66410666779003060737fc1f165b81f048dc2ef0f4d37dce34db2ba59572208" },
  "src/modules/ota/rewardsRecordAdmission.js": { algorithm: "sha256", encoding: "hex", digest: "1dc2faecf8c8bf5a87b489d23409cced818f5b5ac51fe8d05423cd62e17e7c53" },
  "src/modules/restrictedRewardCurrencies.js": { algorithm: "sha256", encoding: "hex", digest: "9658eac7d886b8846a3275a9f6bd362b3a1399309af93e243f6400ccb287afc3" },
  "src/modules/rewardsCatalog.js": { algorithm: "sha256", encoding: "hex", digest: "5c9f864e201b250dca6d1cf07e019a4618155d89833c912e9976ce406336dccf" },
  "src/modules/rewardsCatalogJuly2026Entries.js": { algorithm: "sha256", encoding: "hex", digest: "0a36beb0bbddd208b14ea6659256a717ce746efb3e080d1bba48fd6eebf60e7e" },
  "src/modules/rewardsCatalogTrust.js": { algorithm: "sha256", encoding: "hex", digest: "9b4579928c2592f08e1188bf0d14067bcdab7507ce36924d129b44efb5a202f1" },
  "src/modules/rewardsDeclaredUniverse.js": { algorithm: "sha256", encoding: "hex", digest: "bdbc0181d0bc261af90ee98c9a7e4c1555005d5c2a84d527ad82057a23ef47a3" },
  "src/modules/rewardsEvidenceReceipt.js": { algorithm: "sha256", encoding: "hex", digest: "3d907647b79171e1e23bb3870b05e9895dddb42c3d10965c70dc04191b97a7a0" },
  "src/modules/rewardsEvidenceRuntime.js": { algorithm: "sha256", encoding: "hex", digest: "c7838c26008830076670552c049a30cbe853782c3f9b0255043bc1d09e29df4b" },
  "src/modules/rewardsRuntime.js": { algorithm: "sha256", encoding: "hex", digest: "5a9617543ab7ac5d727169dcbfd234266aeffbc26a6e8d49817d99b44b203e64" },
  "scripts/freshness-anchor-accounting-preload.mjs": { algorithm: "sha256", encoding: "hex", digest: "353f897c2f3bcd7ae0158c727515fcf69312b6a9266cbce7586fe30ad0c43427" },
  "scripts/freshness-k1-original-startup-preload.mjs": { algorithm: "sha256", encoding: "hex", digest: "fd463e10a5ac9362569f12f30e789d1f044da8568aa0a9312ab2b24ec3d9a9c2" },
  "scripts/freshness-k1-startup-files.mjs": { algorithm: "sha256", encoding: "hex", digest: "5189caa1b99a60c52dee5d6bef76c1b5d39ddb445c9e0a290b094d70c10a416b" },
  "scripts/freshness-k1-startup-sql.mjs": { algorithm: "sha256", encoding: "hex", digest: "ac8c91825f3fa4e5d4bc734e2339c0d633f812e8e5c0c1b09ed1e41e0ed6ae20" },
  "scripts/freshness-c341-isolated-context.mjs": { algorithm: "sha256", encoding: "hex", digest: "d5193b5d5029f1e93edbcdf29904d4e62c9ce0549e12f4e25a758fd3673f6831" },
  "scripts/freshness-c341-finalize-day.mjs": { algorithm: "sha256", encoding: "hex", digest: "a3f80defee139482ecc362d772f7de0fba37a48a87054894e069bb709189f229" },
  "shared/c341IsolatedPilotTarget.js": { algorithm: "sha256", encoding: "hex", digest: "5f518b60ba5cbd4cb4edb6fab7788dc824b4c40f333ff3d4bb7554544b2c50ed" },
  "worker/src/routes/catalogControlC341PilotContext.js": { algorithm: "sha256", encoding: "hex", digest: "523483698a86eee1b4d1eacf6ddd5aaf3548c64486d720fbd44e514967eef008" },
  "worker/src/routes/catalogControlC341PilotMonitor.js": { algorithm: "sha256", encoding: "hex", digest: "85b354e03dd2d7bac3a612559bc94149c5866fd55bc2761176cdb9d221413c89" },
  "scripts/freshness-maintenance-bridge.mjs": { algorithm: "sha256", encoding: "hex", digest: "8b34a8571fee82877fda66ba4c9736b07969e67f1eb89311119fbe96bc22a009" },
});
const SELF_SHA256 = "9e842af66aedc97023effad4b953673529be2dc9622e52ed8654aca505c3a11d";
const original = file => {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || fs.realpathSync(file) !== file) refuse("canonical implementation file required");
  return fs.readFileSync(file);
};
function capturedPrivateInput(file) {
  const identity = () => {
    const stat = fs.lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || stat.uid !== BigInt(process.getuid())
      || stat.mode & 0o022n) refuse("protected original FULL input required");
    return ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key])).join("|");
  };
  const before = identity(), bytes = original(file);
  if (identity() !== before) refuse("original FULL input changed during read");
  return { file, bytes, identity: before };
}
function implementation() {
  for (const [name, pin] of Object.entries(IMPLEMENTATION_PINS))
    if (hash(original(path.join(ROOT, name))) !== pin.digest) refuse("implementation closure drift: " + name);
  const self = original(fileURLToPath(import.meta.url)).toString("utf8").replace(/const SELF_SHA256 = "[a-f0-9A-Z]+";/u,
    () => 'const SELF_SHA256 = "' + 'SELF";').trimEnd() + "\n";
  if (hash(self) !== SELF_SHA256) refuse("FULL issuer drift");
}
export async function createRecordedFullCapture(services, input) {
  const prepared = await prepareRecordedNativeCapture(services, input, "FULL");
  return installNativeFullCapture(prepared.services, {
    ...prepared, ownedFull: true, ownedSourceUrls: input.request.sourceUrls,
  });
}

async function prepareRecordedWindowZeroCapture(services, request, adoption, encoded, records) {
  const { claimWindowZeroAnchorChild } = await import("./freshness-pilot-window-zero-permit.mjs");
  const child = await claimWindowZeroAnchorChild(request, encoded);
  const { bindings, stage } = child.preflight;
  const { readPilotEnvironmentDescriptor } = await import("./freshness-pilot-environment.mjs");
  const { APPROVED_ACQUISITION_LEDGER } = await import("./acquisition-approved-extension.mjs");
  const descriptor = readPilotEnvironmentDescriptor(bindings.renewalRoot);
  if (bindings.renewalRoot !== adoption.renewalRoot || child.preflight.approvalReceiptSha256 !== adoption.approvalReceiptSha256
    || descriptor.descriptorSha256 !== bindings.descriptorSha256 || bindings.stateRoot !== request.stateRoot
    || request.ledgerPath !== APPROVED_ACQUISITION_LEDGER || request.runtimeRoot !== path.join(stage.directory, "runtime")
    || descriptor.runtime.root !== request.runtimeRoot || stage.candidate.rootHash !== request.runtimeRootHash
    || process.env.WATCHER_STATE_DIR !== request.stateRoot || process.env.CC_REPO !== descriptor.runtime.applicationCheckout
    || Object.entries(descriptor.watcherEnvironment).some(([name, value]) => process.env[name] !== value))
    refuse("original window-zero descriptor differs");
  const { resolveRecordedProspectiveWindow } = await import("./acquisition-prospective-window.mjs");
  const { assertC265FiniteAllocationPrefix } = await import("./acquisition-prospective-integration.mjs");
  const { finiteProgrammeMatchesAllocation } = await import("./freshness-pilot-protected-context.mjs");
  const load = name => import(pathToFileURL(path.join(request.runtimeRoot, "lib", name)).href);
  const { CatalogLedger, hashJson } = await load("control-plane.mjs");
  const verify = () => { implementation(); child.verify(); return request.runtimeRootHash; };
  const configuration = {
    ledgerPath: request.ledgerPath, journalPath: request.ledgerPath + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow, now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    qualification: false, finite: true, checkIdentity: verify,
    verifyBinding(window) {
      const binding = { status: "RECORDED_WINDOW_BOUND_METADATA", window, windows: records };
      if (window.windowIndex !== 0 || hashJsonValue(window) !== child.preflight.windowRecordSha256
        || !finiteProgrammeMatchesAllocation(binding, child.allocation)) refuse("original window-zero finite allocation changed");
      assertC265FiniteAllocationPrefix(child.allocation, binding, original(request.ledgerPath));
    },
  };
  verify();
  configuration.verifyBinding(resolveRecordedProspectiveWindow(original(request.ledgerPath), {
    ledgerPath: request.ledgerPath, now: new Date(),
  }).window);
  if (services.readAcquisitionLedger(request.ledgerPath).starts !== request.openingStarts)
    refuse("original window-zero opening count changed");
  return { services, root: request.stateRoot, configuration, staged: { runtime: request.runtimeRoot, verify }, CatalogLedger, hashJson,
    nativeVerify(ledger) {
      verify();
      if (!(ledger instanceof CatalogLedger) || ledger.stateRoot !== request.stateRoot
        || ledger.watcherTransportRuntimePackageRootHash !== request.runtimeRootHash)
        refuse("original window-zero ledger differs");
    } };
}

/** Compare a compiled adoption against the root of a validated finite record chain. */
export function assertK1RecordedNativeAdoption(adoptions, records, consumerSha256) {
  const programme = validateProspectiveWindowRecords(records).find(record => record.schemaVersion === 15 && record.windowIndex === 0);
  const adoption = adoptions[0];
  if (!programme || adoptions.length !== 1 || !adoption
    || Object.keys(adoption).sort().join() !== "approvalReceiptSha256,consumerSha256,programmeRootRecordSha256,renewalRoot,schemaVersion"
    || adoption.schemaVersion !== 1 || typeof adoption.renewalRoot !== "string"
    || !path.isAbsolute(adoption.renewalRoot) || fs.realpathSync(adoption.renewalRoot) !== adoption.renewalRoot
    || ["approvalReceiptSha256", "consumerSha256", "programmeRootRecordSha256"].some(key => !/^[a-f0-9]{64}$/.test(adoption[key]))
    || adoption.consumerSha256 !== consumerSha256
    || adoption.programmeRootRecordSha256 !== hashJsonValue(programme)
    || adoption.approvalReceiptSha256 !== programme.approvalReceiptSha256)
    refuse("exact original finite programme and consumer adoption required");
  return adoption;
}

/** Shared held verifier for the fixed FULL and SCOPED consumers. Returned data cannot mint authority. */
export async function prepareRecordedNativeCapture(services, input, domain) {
  const full = domain === "FULL";
  if (!full && domain !== "SCOPED") refuse("original native domain required");
  const c341 = readC341AdoptedProgramme();
  const records = c341?.records ?? RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS;
  const adoptions = c341 ? [{
    schemaVersion: 1, approvalReceiptSha256: c341.sourceAuthoritySha256,
    programmeRootRecordSha256: c341.descriptor.programmeRootSha256,
    consumerSha256: c341.descriptor.consumerDigests[full ? "full" : "scoped"], renewalRoot: c341.renewalRoot,
  }] : full ? RECORDED_PROSPECTIVE_FULL_ADOPTIONS
    : (await import("./acquisition-prospective-scoped.mjs")).RECORDED_PROSPECTIVE_SCOPED_ADOPTIONS;
  const consumer = full ? "scripts/freshness-anchor-accounting-preload.mjs" : "scripts/freshness-scoped-accounting-preload.mjs";
  if (!records.length || !adoptions.length)
    throw Object.assign(new Error("prospective FULL: explicit authenticated adoption not recorded"), { code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
  implementation();
  if (!input || Object.keys(input).join() !== "request" || !process.connected
    || process.env.NODE_OPTIONS || Object.keys(process.env).some(key => key.startsWith("CC_") && /TEST|PROFILE|OVERLAY/.test(key)))
    refuse("original production FULL private request required");
  const request = JSON.parse(JSON.stringify(input.request));
  if (JSON.stringify(request) !== process.env[full ? "CC_K1_ORIGINAL_FULL_PRODUCTION" : "CC_K1_ORIGINAL_SCOPED_PRODUCTION"]
    || request.domain !== (full ? "ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1" : "ORIGINAL_SCOPED_PRODUCTION_OBSERVATION_V1")
    || process.argv[1] !== path.join(request.runtimeRoot, "run.mjs"))
    refuse("original production FULL private request required");
  const adoption = assertK1RecordedNativeAdoption(adoptions, records,
    hash(original(path.join(ROOT, consumer))));
  const windowZeroClaim = process.env.CC_K1_WINDOW_ZERO_ANCHOR_CLAIM;
  if (windowZeroClaim !== undefined) {
    if (!full) refuse("window-zero never admits SCOPED");
    return prepareRecordedWindowZeroCapture(services, request, adoption, windowZeroClaim, records);
  }
  const { readAnchorRenewalConfiguration, ANCHOR_RENEWAL_CONFIG } = await import("./freshness-pilot-anchor-renewal.mjs");
  const { readPilotEnvironmentDescriptor, PILOT_ENVIRONMENT_FILE } = await import("./freshness-pilot-environment.mjs");
  const config = readAnchorRenewalConfiguration(adoption.renewalRoot);
  const descriptor = readPilotEnvironmentDescriptor(adoption.renewalRoot);
  const identities = path.join(os.homedir(), ".config/catalystcash/catalog-control-v19-identities");
  const selectionRoot = path.join(identities, "bounded-selection");
  const { readExecutableSelectionContext } = await import("./option-b-protected-selection.mjs");
  const selection = await readExecutableSelectionContext(selectionRoot), authority = selection.authority;
  if (config.activation !== "ACTIVE" || config.signingPath !== "K1_SUPERVISED" || config.expectedSourceCount !== 2
    || config.maximumStarts !== 4 || descriptor.scopedRun.selectionRoot !== selectionRoot
    || descriptor.runtime.root !== request.runtimeRoot || descriptor.runtime.rootHash !== request.runtimeRootHash
    || descriptor.stateRoot !== request.stateRoot || config.stateRoot !== request.stateRoot || config.ledgerPath !== request.ledgerPath
    || config.appSnapshotCommit !== authority.appSnapshotCommit || descriptor.appSnapshotCommit !== authority.appSnapshotCommit
    || authority.releaseBinding !== descriptor.governedRelease.binding || authority.releaseBundle !== descriptor.governedRelease.bundle
    || hashJsonValue(authority.watcherEnvironment) !== hashJsonValue(descriptor.watcherEnvironment)
    || Object.entries(authority.watcherEnvironment).some(([name, value]) => process.env[name] !== value)
    || selection.mode !== "SUPERVISED" || authority.schemaVersion !== 3 || authority.allocation?.schemaVersion !== 6
    || authority.allocation.acquisitionWindow?.schemaVersion !== 15
    || authority.scope !== "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY"
    || request.runtimeRoot !== path.join(selection.stage.directory, "runtime")
    || request.runtimeRootHash !== selection.stage.candidate.rootHash
    || request.stateRoot !== authority.stateRoot || request.ledgerPath !== authority.ledgerPath)
    refuse("original finite protected selection differs");
  const load = name => import(pathToFileURL(path.join(request.runtimeRoot, "lib", name)).href);
  const { verifyBoundedPilotAuthorization } = await load("bounded-pilot-authorization.mjs");
  await verifyBoundedPilotAuthorization(authority);
  const { scopedRunConfiguration } = await import("./freshness-maintenance-bridge.mjs");
  const scoped = scopedRunConfiguration(selectionRoot);
  if (scoped.owner !== config.ownerPrincipalId || scoped.epoch !== config.ownerEpoch)
    refuse("original finite owner and epoch differ");
  const policyBytes = original(scoped.policyFile);
  const { readAuthenticatedScopedContext } = await import("./freshness-scoped-admission.mjs");
  const { PINNED_CATALOG_PUBLIC_KEYS } = await import("../shared/catalogSigningKeys.js");
  await readAuthenticatedScopedContext({ assignment: { selectionHash: authority.selectionHash, cohort: descriptor.cohort.recordIds },
    owner: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch, now: new Date().toISOString(),
    trusted: { authority, policy: JSON.parse(policyBytes), floorRoot: path.join(authority.stateRoot, "a6-authority-revocations"),
      cohort: descriptor.cohort.recordIds, pinnedKeys: PINNED_CATALOG_PUBLIC_KEYS } });
  const { validateA6PilotAllocation } = await import("../shared/a6PilotAllocation.js");
  validateA6PilotAllocation(authority.allocation, authority);
  const { APPROVED_ACQUISITION_LEDGER } = await import("./acquisition-approved-extension.mjs");
  if (request.ledgerPath !== APPROVED_ACQUISITION_LEDGER) refuse("fixed cumulative ledger required");
  const { resolveRecordedProspectiveWindow } = await import("./acquisition-prospective-window.mjs");
  const { assertC265FiniteAllocationPrefix } = await import("./acquisition-prospective-integration.mjs");
  const { finiteProgrammeMatchesAllocation } = await import("./freshness-pilot-protected-context.mjs");
  const { verifyA6RuntimeRevocationFloor, withA6ActiveAuthority } = await load("a6-authority-revocation-floor.mjs");
  const { readK1ProductionFullPackage } = await import("./freshness-k1-production-full-package.mjs");
  const packaged = await readK1ProductionFullPackage(request.runtimeRoot);
  if (packaged.runtimeRootHash !== request.runtimeRootHash || packaged.observationProtocolHash !== request.observationProtocolHash)
    refuse("original finite packaged runtime differs");
  const pointer = capturedPrivateInput(path.join(selectionRoot, "current.json"));
  const authorityInput = capturedPrivateInput(selection.pointer.authorityFile);
  const fixedInputs = [path.join(adoption.renewalRoot, ANCHOR_RENEWAL_CONFIG), path.join(adoption.renewalRoot, PILOT_ENVIRONMENT_FILE),
    path.join(selectionRoot, "scoped-run.json"), scoped.policyFile].map(capturedPrivateInput);
  fixedInputs.push(pointer, authorityInput);
  if (hash(fixedInputs[0].bytes) !== config.configSha256 || hash(fixedInputs[1].bytes) !== descriptor.descriptorSha256
    || hash(pointer.bytes) !== selection.pointerSha256 || hash(authorityInput.bytes) !== selection.authorityBytesSha256
    || hashJsonValue(scopedRunConfiguration(selectionRoot)) !== hashJsonValue(scoped) || !original(scoped.policyFile).equals(policyBytes))
    refuse("original finite setup inputs changed");
  const verifierBytes = original(path.join(request.runtimeRoot, "lib/runtime-package-integrity.mjs"));
  if (hash(verifierBytes) !== NATIVE_VERIFIER_SHA256) refuse("original verifier drift");
  const verifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
  const floorRoot = path.join(authority.stateRoot, "a6-authority-revocations");
  const verify = () => {
    implementation();
    if (fixedInputs.some(input => {
      const current = capturedPrivateInput(input.file);
      return current.identity !== input.identity || !current.bytes.equals(input.bytes);
    })
      || Date.now() < Date.parse(authority.validFrom) || Date.now() >= Date.parse(authority.validUntil)
      || verifier.verifyRuntimePackageIntegrity({ root: request.runtimeRoot }).rootHash !== request.runtimeRootHash)
      refuse("original finite selection or validity changed");
    verifyA6RuntimeRevocationFloor({ root: floorRoot, authority });
    return request.runtimeRootHash;
  };
  const { CatalogLedger, hashJson } = await load("control-plane.mjs");
  const nativeVerify = ledger => {
    verify();
    if (!(ledger instanceof CatalogLedger) || ledger.stateRoot !== request.stateRoot
      || ledger.watcherTransportRuntimePackageRootHash !== request.runtimeRootHash)
      refuse("original private native ledger required");
  };
  const guardedServices = { ...services, withLedgerLock(file, operation, options) {
    return withA6ActiveAuthority({ root: floorRoot, authority }, () => services.withLedgerLock(file, operation, options));
  } };
  const configuration = {
    ledgerPath: request.ledgerPath, journalPath: request.ledgerPath + ".prospective-integration-attempts.jsonl",
    resolve: resolveRecordedProspectiveWindow,
    now: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    qualification: false, finite: true, checkIdentity: verify,
    verifyBinding(window) {
      if (!finiteProgrammeMatchesAllocation({ status: "RECORDED_WINDOW_BOUND_METADATA", window,
        windows: records }, authority.allocation))
        refuse("signed and recorded finite programmes differ");
      assertC265FiniteAllocationPrefix(authority.allocation,
        { window, windows: records }, original(request.ledgerPath));
    },
  };
  if (!full) {
    const contextFile = process.env.CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH;
    const occurrence = capturedPrivateInput(contextFile);
    if (path.dirname(path.dirname(contextFile)) !== request.stateRoot
      || !path.basename(path.dirname(contextFile)).startsWith(".scoped-context-")
      || path.basename(contextFile) !== "context.json"
      || hashJsonValue(JSON.parse(occurrence.bytes)) !== hashJsonValue(request.scopedOccurrence)
      || request.scopedOccurrence.owner !== config.ownerPrincipalId
      || request.scopedOccurrence.ownerEpoch !== config.ownerEpoch
      || request.scopedOccurrence.authorityHash !== hash(authorityInput.bytes)
      || request.scopedOccurrence.selectionHash !== authority.selectionHash
      || request.scopedOccurrence.authorityEpoch !== authority.authorityEpoch)
      refuse("original finite SCOPED occurrence differs");
    fixedInputs.push(occurrence);
  }
  verify();
  const initial = resolveRecordedProspectiveWindow(original(request.ledgerPath), {
    ledgerPath: request.ledgerPath, now: new Date(),
  });
  if (!finiteProgrammeMatchesAllocation(initial, authority.allocation))
    refuse("current recorded finite programme required");
  configuration.verifyBinding(initial.window);
  if (services.readAcquisitionLedger(request.ledgerPath).starts !== request.openingStarts) refuse("original opening count changed");
  return { root: request.stateRoot, configuration,
    staged: { runtime: request.runtimeRoot, verify }, nativeVerify, CatalogLedger, hashJson,
    authority, descriptor, request, services: guardedServices };

}
function hashJsonValue(value) {
  return hash(JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item));
}
async function stage(root, checkIdentity, packagedRuntime) {
  implementation(); checkIdentity();
  if (packagedRuntime !== undefined) {
    if (packagedRuntime !== path.join(root, "production-package", "runtime"))
      refuse("private TEST package required");
    const { readK1ProductionFullPackage } = await import("./freshness-k1-production-full-package.mjs");
    const packaged = await readK1ProductionFullPackage(packagedRuntime);
    const identity = fs.lstatSync(packagedRuntime);
    const verifierBytes = original(path.join(packagedRuntime, "lib/runtime-package-integrity.mjs"));
    if (hash(verifierBytes) !== NATIVE_VERIFIER_SHA256) refuse("original verifier drift");
    const verifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
    const verify = () => {
      implementation(); checkIdentity();
      const current = fs.lstatSync(packagedRuntime);
      if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino
        || fs.realpathSync(packagedRuntime) !== packagedRuntime || (current.mode & 0o777) !== 0o700
        || verifier.verifyRuntimePackageIntegrity({ root: packagedRuntime }).rootHash !== packaged.runtimeRootHash)
        refuse("fixed TEST package inventory drift");
      return packaged.runtimeRootHash;
    };
    verify();
    return { runtime: packagedRuntime, verify };
  }
  const pins = JSON.parse(original(path.join(ROOT, "scripts/runtime-patches/full-window-run.pins.json")));
  const archiveBytes = original(path.join(ROOT, "scripts/runtime-patches/base-runtime.json.gz"));
  if (hash(archiveBytes) !== "760ec279a8f5ced002c702966ac9a220cdaef84d2705a11942d8bc0c799f8988") refuse("original archive drift");
  const base = path.join(root, "full-window-base"), prepared = path.join(root, "full-window-prepared"), runtime = path.join(prepared, "runtime");
  const { prepareFreshnessRuntime } = await import("./prepare-freshness-runtime.mjs");
  const { fullWindowTransform, FULL_WINDOW_CONTEXT } = await import("./runtime-patches/full-window-run.mjs");
  const archive = JSON.parse(zlib.gunzipSync(archiveBytes));
  const verifierBytes = Buffer.from(archive.find(([name]) => name === "lib/runtime-package-integrity.mjs")[1], "base64");
  if (hash(verifierBytes) !== NATIVE_VERIFIER_SHA256) refuse("original verifier drift");
  const verifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
  if (!fs.existsSync(runtime)) {
    if (fs.existsSync(base) || fs.existsSync(prepared)) refuse("partial FULL staging retained");
    fs.mkdirSync(base, { mode: 0o700 });
    for (const [name, encoded] of archive) {
      const file = path.join(base, name);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, Buffer.from(encoded, "base64"), { flag: "wx", mode: name === MANIFEST ? 0o400 : 0o600 });
    }
    implementation(); checkIdentity();
    const preparedResult = await prepareFreshnessRuntime({ source: base, output: prepared });
    if (preparedResult.outputRootHash !== pins.inputRootHash) refuse("fixed original native producer package required");
    for (const name of Object.keys(pins.files)) {
      const file = path.join(runtime, name), bytes = fullWindowTransform(name, original(file));
      fs.chmodSync(file, 0o600); fs.writeFileSync(file, bytes); fs.chmodSync(file, 0o400);
    }
    fs.writeFileSync(path.join(runtime, "lib/full-window-context.mjs"), FULL_WINDOW_CONTEXT, { flag: "wx", mode: 0o400 });
    const manifest = verifier.buildRuntimePackageManifest(runtime);
    fs.chmodSync(path.join(runtime, MANIFEST), 0o600);
    fs.writeFileSync(path.join(runtime, MANIFEST), JSON.stringify(manifest, null, 2) + "\n"); fs.chmodSync(path.join(runtime, MANIFEST), 0o400);
  }
  const identity = fs.lstatSync(runtime);
  const verify = () => {
    implementation(); checkIdentity();
    const current = fs.lstatSync(runtime);
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino
      || fs.realpathSync(runtime) !== runtime || (current.mode & 0o777) !== 0o700) refuse("FULL package identity changed");
    if (verifier.verifyRuntimePackageIntegrity({ root: runtime }).rootHash !== pins.outputRootHash) refuse("fixed FULL package inventory drift");
    return pins.outputRootHash;
  };
  verify();
  return { runtime, verify };
}
export async function createTestFullCapture(services, input, prepareScoped = null) {
  const { nativeRuntimeRoot, packagedRuntime, ownedFull = false, ...windowInput } = input;
  if (typeof ownedFull !== "boolean") refuse("boolean original FULL ownership required");
  const { configuration } = testProspectiveConfiguration(windowInput);
  const root = path.dirname(configuration.ledgerPath), staged = await stage(root, configuration.checkIdentity, packagedRuntime);
  // The path names an existing exact accepted verifier; no caller-selected code/root is trusted.
  const { verifyAcceptedNativeRuntimeRoot } = await import("./rewards-native-record-consumer-compiler.mjs");
  staged.verify(); const nativeRoot = verifyAcceptedNativeRuntimeRoot(nativeRuntimeRoot);
  const { CatalogLedger, hashJson } = await import(pathToFileURL(path.join(nativeRoot, "lib/control-plane.mjs")).href);
  const nativeVerify = ledger => {
    staged.verify(); verifyAcceptedNativeRuntimeRoot(nativeRoot);
    if (!(ledger instanceof CatalogLedger) || ledger.watcherTransportRuntimePackageRootHash !== staged.verify()
      || fs.realpathSync(ledger.stateRoot) !== ledger.stateRoot || !ledger.stateRoot.startsWith(root + path.sep))
      refuse("original native ledger class, producer root and private state required");
  };
  return installNativeFullCapture(services, { root, configuration, staged, nativeVerify, CatalogLedger, hashJson, prepareScoped, ownedFull });
}
export async function installNativeFullCapture(services, { root, configuration, staged, nativeVerify, CatalogLedger, hashJson,
  prepareScoped = null, ownedFull = false, ownedSourceUrls = null }) {
  const scoped = prepareScoped ? await prepareScoped({ root, configuration, runtimeRoot: staged.runtime,
    verifyPackage: staged.verify, nativeVerify, CatalogLedger, hashJson }) : null;
  const openingBytes = ownedFull ? original(configuration.ledgerPath) : null;
  let committedBytes = openingBytes;
  const ledgerIdentity = ownedFull ? fs.lstatSync(configuration.ledgerPath) : null;
  let phase = "UNBOUND", fullAttemptId = null, appendedStarts = 0;
  const checkOwnedLedger = () => {
    if (!ownedFull) return;
    const named = fs.lstatSync(configuration.ledgerPath);
    if (named.dev !== ledgerIdentity.dev || named.ino !== ledgerIdentity.ino || named.uid !== ledgerIdentity.uid
      || named.mode !== ledgerIdentity.mode || named.nlink !== 1 || !original(configuration.ledgerPath).equals(committedBytes))
      refuse("owned FULL ledger changed");
  };
  const captureServices = ownedFull ? { ...services, appendRecord(file, record) {
    if (phase !== "BOUND" || appendedStarts >= 4 || file !== configuration.ledgerPath || record.acquisition?.phase !== "anchor")
      refuse("original FULL owned allowance exhausted");
    checkOwnedLedger();
    services.appendRecord(file, record);
    committedBytes = Buffer.concat([committedBytes, Buffer.from(JSON.stringify(record) + "\n")]);
    appendedStarts++;
    checkOwnedLedger();
  } } : services;
  const captureConfiguration = ownedFull ? { ...configuration, checkBeforeStart() {
    if (phase !== "BOUND" || appendedStarts >= 4) refuse("original FULL owned allowance required before DNS");
    checkOwnedLedger(); configuration.checkBeforeStart?.();
  } } : configuration;
  const release = services.registerScheduler();
  const guard = installSharedAdmittedTransportGuard({ label: "prospective-full",
    codes: { unadmitted: "ACQUISITION_WINDOW_TRANSPORT_REFUSED", concurrent: "ACQUISITION_WINDOW_CONCURRENT" },
    inProcessOnly: configuration.qualification, registrationServices: services });
  let closed = false, active = false;
  try {
    staged.verify();
    const hook = await import(pathToFileURL(path.join(staged.runtime, "lib/full-window-context.mjs")).href);
    hook.installFullWindow({ CatalogLedger, async source(args, operation) {
      const [ledger, runAttemptId, sourceRegistryHash, source] = args;
      nativeVerify(ledger);
      if (scoped && ledger.getAttempt(runAttemptId)?.run_kind === "SCOPED") {
        if (closed || active) refuse("one original source context required");
        active = true;
        try { return await scoped.observe(args, operation, guard); } finally { active = false; }
      }
      if (scoped) refuse("the installed SCOPED consumer cannot run FULL");
      if (closed || active || typeof runAttemptId !== "string" || !runAttemptId || typeof sourceRegistryHash !== "string"
        || sourceRegistryHash !== ledger.getMeta("registry_hash")
        || hashJson(ledger.sourceSnapshot(source.sourceId)?.registry) !== hashJson(source)
        || source.fetchMode !== "HTTP" || source.urls?.length !== 1 || source.urls[0].role !== "PRIMARY") refuse("one original FULL source context required");
      const sourceId = source.sourceId, sourceIdentity = hashJson(source);
      const verifyAttempt = () => {
        if (ownedFull && (phase !== "BOUND" || runAttemptId !== fullAttemptId)) refuse("original owned FULL attempt required");
        if (ownedSourceUrls && (!ownedSourceUrls.some(row => row.sourceId === sourceId && row.url === source.urls[0].url)
          || ownedSourceUrls.length !== 2 || new Set(ownedSourceUrls.map(row => row.sourceId)).size !== 2))
          refuse("original owned FULL sources differ");
        checkOwnedLedger();
        const current = ledger.getAttempt(runAttemptId), liveSource = ledger.sourceSnapshot(sourceId);
        if (sourceRegistryHash !== ledger.getMeta("registry_hash") || !liveSource?.active
          || hashJson(liveSource.registry) !== sourceIdentity || hashJson(source) !== sourceIdentity)
          refuse("original FULL registry/source changed before START");
        if (!current || current.run_kind !== "FULL" || current.state !== "RUNNING"
          || current.registry_hash !== sourceRegistryHash || current.scoped_source_count !== current.registry_source_count)
          refuse("running original FULL attempt required before START");
      };
      verifyAttempt();
      active = true;
      try {
        const capture = bindProspectiveCapture(captureServices, captureConfiguration, source.urls[0].url, {
          phase: "anchor", anchor: true, sourceId: source.sourceId, runAttemptId, guard,
          verify: () => { nativeVerify(ledger); verifyAttempt(); }, contextMatches: identity => hook.currentFullIdentity() === identity,
          run: operation,
          outcome: result => ({ sourceId: source.sourceId, runAttemptId, documents: (result?.provenanceDocuments || [])
            .filter(document => document.receiptCanonicalHash).map(document => ({ phase: document.phase,
              bodySha256: document.rawContentHash, byteLength: document.rawByteLength, receiptSha256: document.receiptCanonicalHash })) }),
        });
        return (await capture.run()).citation;
      } finally { active = false; }
    } });
    staged.verify();
    // The actual entry is evaluated by Node after its accounting preload completes.
    // Importing it here in production would run main before the observer can bind.
    const run = configuration.qualification ? await import(pathToFileURL(path.join(staged.runtime, "run.mjs")).href) : null;
    const close = () => {
      if (active) refuse("source still active");
      if (!closed) { closed = true; phase = "CLOSED"; guard.restore(); release(); }
    };
    return Object.freeze({ runtimeRoot: staged.runtime, runtimeRootHash: staged.verify(),
      ...(run ? { observeSource: run.observeSource } : {}),
      ...(scoped ? { campaign: scoped.campaign } : {}),
      ...(ownedFull ? {
        bindOwnedFullAttempt(attemptId) {
          try {
            if (closed || phase !== "UNBOUND" || !/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(attemptId))
              refuse("one original FULL attempt required");
            services.withLedgerLock(configuration.ledgerPath, () => { checkOwnedLedger(); fullAttemptId = attemptId; phase = "BOUND"; });
          } catch (error) { phase = "REFUSED"; throw error; }
        },
        closeOwnedFullAttempt() {
          try {
            if (phase !== "BOUND" || active) refuse("bound settled original FULL required");
            services.withLedgerLock(configuration.ledgerPath, checkOwnedLedger);
          } finally { close(); }
        },
        ownedFullState: () => Object.freeze({ phase, fullAttemptId,
          attributionId: fullAttemptId?.slice(5).replaceAll("-", "") ?? null, appendedStarts, executionAuthority: false }),
        restore: close,
      } : {}),
      close });
  } catch (error) { guard.restore(); release(); throw error; }
}
