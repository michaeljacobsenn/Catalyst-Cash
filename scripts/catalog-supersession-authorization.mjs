import { V53_ID, validateDailyCatalogCensusAuthorization } from "./catalog-census-daily-catalog-authorization.mjs";
import { V54_ID, validateRecordedLimitsCensusAuthorization } from "./catalog-census-recorded-limits-authorization.mjs";
import { V50_ID, V51_ID, V52_ID, validateAcquisitionPolicyCensusAuthorization } from "./catalog-census-acquisition-policy-authorization.mjs";
import { V49_ID, validateFinitePilotCensusAuthorization } from "./catalog-census-finite-pilot-authorization.mjs";
import { V48_ID, validateFreshnessPolicyCensusAuthorization } from "./catalog-census-freshness-policy-authorization.mjs";
import { V47_ID, validateGitHubCloseoutCensusAuthorization } from "./catalog-census-github-closeout-authorization.mjs";
import {V46_ID,V19_8_ID,validateFullOwnedBonusAuthorization} from "./catalog-full-owned-bonus-authorization.mjs";
import { V45_ID, validateReservationPointsAuthorization } from "./catalog-reservation-points-authorization.mjs";
import { V44_ID, V19_7_ID, validateNextBonusAuthorization } from "./catalog-next-bonus-authorization.mjs";
import { V42_ID, validateMaterialBonusCensusAuthorization } from "./catalog-census-material-bonus-authorization.mjs";
import { V43_ID, V19_6_ID, validateConsolidatedBonusAuthorization } from "./catalog-consolidated-bonus-authorization.mjs";
import { V19_5_ID, validateMaterialRecordRefreshAuthorization } from "./catalog-record-material-refresh-authorization.mjs";
import { V41_ID, validateSourceCensusRefreshAuthorization } from "./catalog-census-source-refresh-authorization.mjs";
import { V40_ID, validatePublishedCensusRefreshAuthorization } from "./catalog-census-published-refresh-authorization.mjs";
import { V39_ID, validateCensusRefreshAuthorization } from "./catalog-census-refresh-authorization.mjs";
import { V19_3_ID, validateRefreshSupersessionAuthorization } from "./catalog-record-refresh-authorization.mjs";
// Fixed authorization for the reviewed v19.2 / v28.1 transition, not adoption.
// Historical selector: 2f915b2086bec225038de466e14dfd37cb00adba.
// Census source: d7c0829e57cc6f97b36f4e7a9fe6634412ad0c69.
// Explicit endpoint tuples bind surface, signal, origin, full path, unit, role,
// and old/new value. Evidence references are bound to each reviewed transition;
// changing a digest or substituting another existing package cannot authorize it.
// These are migration chain policy data; the proposal cannot redefine its policy.
function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
const RECORD_SELECTOR = freeze({
  "surfaceId": "PUBLIC_WELCOME_BONUSES",
  "selectorId": "public-welcome-bonuses-v1",
  "tombstoneCohortId": "retired-public-welcome-bonuses",
  "predecessorPins": {
    "expectedCount": 138,
    "expectedIdHash": "87264e2b683a5f6d68d51216694b7e084f948aa97f31c650ff9fe1244879b77f",
    "tombstoneRecordIds": [
      "bonus:amex-gold-100000-6000-180",
      "bonus:andrews-titanium-10000-1500-90",
      "bonus:barclays-princess-20000-1000-90",
      "bonus:us-bank-business-altitude-connect-75000-6000-180"
    ],
    "tombstoneExpectedIdHash": "55a7849c1e11c4f1702ea9e7134cd980b736cbb554b8dbade1f52c8de0e51e37"
  },
  "successorPins": {
    "expectedCount": 140,
    "expectedIdHash": "8212ea421ef2e118af22e045cbdf77602bf51ff8b63e8e55ec2a846ce20ca189",
    "tombstoneRecordIds": [
      "bonus:amex-gold-100000-6000-180",
      "bonus:andrews-titanium-10000-1500-90",
      "bonus:barclays-princess-20000-1000-90",
      "bonus:chase-sapphire-preferred-100000-5000-90",
      "bonus:chase-world-of-hyatt-business-60000-5000-90",
      "bonus:us-bank-business-altitude-connect-75000-6000-180"
    ],
    "tombstoneExpectedIdHash": "a61e196de346cb0d45acaffd9cd6b545a3febdd792252cc79a3aaf80f187525e"
  }
});
const RECORD_PAIRS = freeze([
  {
    "retiredRecordId": "bonus:chase-sapphire-preferred-100000-5000-90",
    "replacementRecordId": "bonus:chase-sapphire-preferred-75000-5000-90",
    "retiredAs": "RECORD_TOMBSTONE",
    "evidence": {
      "kind": "retained-official-source-package",
      "package": "Testing and QA/real-source-evidence-20260910/source-coverage-package-result.json",
      "sha256": "843902f563c387d3a6f87ab8158a75a5b14f63e100f3556d6ecbf5eb5c91aacb"
    }
  },
  {
    "retiredRecordId": "bonus:chase-world-of-hyatt-business-60000-5000-90",
    "replacementRecordId": "bonus:chase-world-of-hyatt-business-70000-7000-90",
    "retiredAs": "RECORD_TOMBSTONE",
    "evidence": {
      "kind": "retained-official-source-package",
      "package": "Testing and QA/real-source-evidence-20260910/source-coverage-package-result.json",
      "sha256": "843902f563c387d3a6f87ab8158a75a5b14f63e100f3556d6ecbf5eb5c91aacb"
    }
  }
]);
const IDENTITY_MAPPINGS = freeze([
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-sapphire-preferred-100000-5000-90","cu:69a49899b2a9b8b68ab6398f55dd1341ce2d8b804bc024224e6d46de9b6d8fec","CANONICAL_FACT","92e7945bffcced40e1447ef64b3b83e3e08507d1fdc48ecfa83016fe67b0a825",null,"cu:69a49899b2a9b8b68ab6398f55dd1341ce2d8b804bc024224e6d46de9b6d8fec","f7a3239e4f40ee422ce97ba72f581f6802f12a4c55376caadb7144c8f929afe8"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#RETIRED_PUBLIC_WELCOME_BONUS_IDS","src/modules/publicWelcomeBonusCatalog.js","$/@value=bonus:chase-sapphire-preferred-100000-5000-90","cu:9721f19c8db8db6d69e8b2f8ad534574ba0cc934c743de88e0f77019e60986d2","CANONICAL_FACT","a18248295a183f917124deed239dc44b8d657a25bfe270fd0f09eca92a2aaf66",null,"cu:9721f19c8db8db6d69e8b2f8ad534574ba0cc934c743de88e0f77019e60986d2","995ef16f6b8c17e17f57df7609b5561071b6dbd0bdaa19a8598e30788efefd15"],["RECORD_TOMBSTONE"],["CANONICAL_TARGET_CHANGED","IDENTITY_CHANGED","SEMANTIC_IDENTITY_CHANGED","VALUE_HASH_CHANGED"],[]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-world-of-hyatt-business-60000-5000-90","cu:6e6097911bc9d25fe57dfb3d8b42b81a93de68e200d37a0e408daf7ad90ea8ba","CANONICAL_FACT","045ad334ee79062137b9dda7fd8cba6ee123a787f46850499e307db44c273bbc",null,"cu:6e6097911bc9d25fe57dfb3d8b42b81a93de68e200d37a0e408daf7ad90ea8ba","98c354bc8b4023008d0ccdf696be03d09d20370060ff3eeab49c443187b32a10"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#RETIRED_PUBLIC_WELCOME_BONUS_IDS","src/modules/publicWelcomeBonusCatalog.js","$/@value=bonus:chase-world-of-hyatt-business-60000-5000-90","cu:46776e72a8379beed36e3c482ddc4b9c2e1d85850378a8f768750e4265692773","CANONICAL_FACT","30f740212e1453f4446575100ac5d98704371050bed2866b6e7ec89c2e47b5b0",null,"cu:46776e72a8379beed36e3c482ddc4b9c2e1d85850378a8f768750e4265692773","e529038d7e0d41653b3a9e837efc98cb91192a1cd1a9927b0ecc79b40b79c824"],["RECORD_TOMBSTONE"],["CANONICAL_TARGET_CHANGED","IDENTITY_CHANGED","SEMANTIC_IDENTITY_CHANGED","VALUE_HASH_CHANGED"],[]],
  [["ROTATING_CATEGORIES","logical:ROTATING_CATEGORIES","public/data/catalog.json#REWARDS_CATALOG","$/Southwest Rapid Rewards Priority","cu:6b5f338a8afada3a9ae3b025e7908ec28d81263cafc8616726fb52eaab05bd1c","CANONICAL_FACT","e87a8c275ec3507b4bde72fa483bda099687676d6af10c6584089c7f7cd4aa63",null,"cu:6b5f338a8afada3a9ae3b025e7908ec28d81263cafc8616726fb52eaab05bd1c","5e55a600ae24a7dd0712d8a0e417351a08ac484b1edbfd9ee09cb2843f7902d4"],["ROTATING_CATEGORIES","logical:ROTATING_CATEGORIES","public/data/catalog.json#REWARDS_CATALOG","$/Southwest Rapid Rewards Priority","cu:6b5f338a8afada3a9ae3b025e7908ec28d81263cafc8616726fb52eaab05bd1c","CANONICAL_FACT","31ee080d80c4d78c22c8edce05e62424af9afc34c5cdaa23355699c37b9cf946",null,"cu:6b5f338a8afada3a9ae3b025e7908ec28d81263cafc8616726fb52eaab05bd1c","5e55a600ae24a7dd0712d8a0e417351a08ac484b1edbfd9ee09cb2843f7902d4"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:priority-model-correction-result#1053e7e0b3f704063d968dfb2f6cecf44c75c5dd671ef1a1bb268d4258983291"]],
  [["REWARDS_CATALOG","collection:src/modules/rewardsCatalog.js#REWARDS_CATALOG","src/modules/rewardsCatalog.js","$/Southwest Rapid Rewards Priority","cu:a8d80d9534acfb9392f556fca89004f1cf35a14c61926957427c79ad8bb4a9ef","CANONICAL_FACT","a588a20b42a1b5952464714ffffff362361a310f2de1fe9d87b5db27d4f26c00",null,"cu:a8d80d9534acfb9392f556fca89004f1cf35a14c61926957427c79ad8bb4a9ef","1bb50b285e049f2df07dd0058f9199b6df44f64b8e70260d95741234399448f6"],["REWARDS_CATALOG","collection:src/modules/rewardsCatalog.js#REWARDS_CATALOG","src/modules/rewardsCatalog.js","$/Southwest Rapid Rewards Priority","cu:a8d80d9534acfb9392f556fca89004f1cf35a14c61926957427c79ad8bb4a9ef","CANONICAL_FACT","826463f54d8dd5fb766c319cda1b5a324494fa08e659e2edafad7c027ce93f02",null,"cu:a8d80d9534acfb9392f556fca89004f1cf35a14c61926957427c79ad8bb4a9ef","1bb50b285e049f2df07dd0058f9199b6df44f64b8e70260d95741234399448f6"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:priority-model-correction-result#1053e7e0b3f704063d968dfb2f6cecf44c75c5dd671ef1a1bb268d4258983291"]],
  [["CANCELLATION_LINKS","collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS","src/modules/tabs/renewals/helpers.ts","$/youtube music","cu:13635fb41b7d0ce8497595fa41a4f635d5eb29675c9752158e9ac388443307e9","CANONICAL_FACT","6ca8ee0ab57d455c1fe174ea5bf475147d1ea4e66b9512439699195daf9050c8",null,"cu:13635fb41b7d0ce8497595fa41a4f635d5eb29675c9752158e9ac388443307e9","1b1f35101df470f4302ea27d04a03723fc50e72d228ff6ca5e76380e05f4c36f"],["CANCELLATION_LINKS","collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS","src/modules/tabs/renewals/helpers.ts","$/youtube music","cu:13635fb41b7d0ce8497595fa41a4f635d5eb29675c9752158e9ac388443307e9","CANONICAL_FACT","0cf1ec1752053fa6b4b42979a45e81ee1f51984996f91d8f2076af110e23522f",null,"cu:13635fb41b7d0ce8497595fa41a4f635d5eb29675c9752158e9ac388443307e9","1b1f35101df470f4302ea27d04a03723fc50e72d228ff6ca5e76380e05f4c36f"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-disney-visa-50-500-90","cu:19836e92e3de92cd6c8271e4ad196b574879009d8d44d62c2e2aa44d3ed16620","CANONICAL_FACT","68442793a195933798d23fbc6148efb68ed67b58f70fe90e313033caf8eff036",null,"cu:19836e92e3de92cd6c8271e4ad196b574879009d8d44d62c2e2aa44d3ed16620","bb49b6062eb37adc80513e9ea138f4c5ccdde5a8be052eccb9ae9fb30b7c5f3f"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-disney-visa-50-500-90","cu:19836e92e3de92cd6c8271e4ad196b574879009d8d44d62c2e2aa44d3ed16620","CANONICAL_FACT","24814e44fe3cbb59e29dee7045f0c6ae77e19b4e790fbbffc4c7a23e84a0118d",null,"cu:19836e92e3de92cd6c8271e4ad196b574879009d8d44d62c2e2aa44d3ed16620","bb49b6062eb37adc80513e9ea138f4c5ccdde5a8be052eccb9ae9fb30b7c5f3f"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-southwest-plus-50000-1000-90","cu:2ab9792540c44e42fd45e01dc8e01fa84cdf385ba24d8867080fbfe34069f8c0","CANONICAL_FACT","d1aa65465007eb94dd88737eb1c739902088f71df76e3ec602bedc2763b7dcbb",null,"cu:2ab9792540c44e42fd45e01dc8e01fa84cdf385ba24d8867080fbfe34069f8c0","e16fc4de509f7a90c250cc31a5f486c216b5d62fd53270e184d8ad5df1550b7c"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-southwest-plus-50000-1000-90","cu:2ab9792540c44e42fd45e01dc8e01fa84cdf385ba24d8867080fbfe34069f8c0","CANONICAL_FACT","d35ba0139d48f396516e29b3d9555e3331be5242c64ee7ea03310ed0ab21c601",null,"cu:2ab9792540c44e42fd45e01dc8e01fa84cdf385ba24d8867080fbfe34069f8c0","e16fc4de509f7a90c250cc31a5f486c216b5d62fd53270e184d8ad5df1550b7c"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:bofa-atmos-business-70000-4000-90","cu:2ae6b3ac86b819b9a60212c3fb48b31c31ffac33a64907784f613dce4138b5b2","CANONICAL_FACT","2a63bdbb07553af9094b19d888cfb0fbe76298d963fbda94145ea85aa3c02009",null,"cu:2ae6b3ac86b819b9a60212c3fb48b31c31ffac33a64907784f613dce4138b5b2","e2980c162ac5b88adf128d0dcb6fd91c5d50b521b97019d17abab05e24a86d07"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:bofa-atmos-business-70000-4000-90","cu:2ae6b3ac86b819b9a60212c3fb48b31c31ffac33a64907784f613dce4138b5b2","CANONICAL_FACT","a370d19f4c0c5ce84743d4594875b926d5549e717ae5cd1c3078a3f30ab28a21",null,"cu:2ae6b3ac86b819b9a60212c3fb48b31c31ffac33a64907784f613dce4138b5b2","e2980c162ac5b88adf128d0dcb6fd91c5d50b521b97019d17abab05e24a86d07"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:barclays-wyndham-earner-plus-45000-1000-90","cu:3f53e7e2140277b4ed41e0f116db89015ff63f063f537231cb0189e5f4e7848b","CANONICAL_FACT","bd6fca8b0d5e3ae68da2792433bb65196c6463d5428fb97ce1fa264fe515ddd8",null,"cu:3f53e7e2140277b4ed41e0f116db89015ff63f063f537231cb0189e5f4e7848b","e725a75b817cd24064b3c760450e144fce400808d11879ab11bebe5f42ab3844"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:barclays-wyndham-earner-plus-45000-1000-90","cu:3f53e7e2140277b4ed41e0f116db89015ff63f063f537231cb0189e5f4e7848b","CANONICAL_FACT","a324c77b03f9a444c2ccc3f05813e6704ac866b438d92e7fd670e680e945f808",null,"cu:3f53e7e2140277b4ed41e0f116db89015ff63f063f537231cb0189e5f4e7848b","e725a75b817cd24064b3c760450e144fce400808d11879ab11bebe5f42ab3844"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-aer-lingus-75000-5000-90","cu:56eb72072bda4eaebb7fa08619fa406dcff614e77a39d3fa9f35ade1331371fb","CANONICAL_FACT","0809ff0f5a402154c5ebfaa471a3ac7d8609f537ea3dac29b38806e6b58230dc",null,"cu:56eb72072bda4eaebb7fa08619fa406dcff614e77a39d3fa9f35ade1331371fb","e0d72626bf5023eb429e8172e3853fcce08d6faff6d40f71cdf77eeb4aaeaa02"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-aer-lingus-75000-5000-90","cu:56eb72072bda4eaebb7fa08619fa406dcff614e77a39d3fa9f35ade1331371fb","CANONICAL_FACT","6d62421b0d7609cab171be41bfd47084b5c7a6a9ac735ac7a85dad1418a8eb2e",null,"cu:56eb72072bda4eaebb7fa08619fa406dcff614e77a39d3fa9f35ade1331371fb","e0d72626bf5023eb429e8172e3853fcce08d6faff6d40f71cdf77eeb4aaeaa02"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:barclays-wyndham-earner-30000-1000-90","cu:5943854ce18c475c3e330540089c76fba80aa52042426f476b4714fced858a4d","CANONICAL_FACT","75b573d39484de9b1e59e09f064b7ee2fdf228a9a452e33e846bee9991f1d067",null,"cu:5943854ce18c475c3e330540089c76fba80aa52042426f476b4714fced858a4d","cbd0b4cd90bafe02700a5712c43555d81ccc071e6b2f8d716418fcd8771588e6"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:barclays-wyndham-earner-30000-1000-90","cu:5943854ce18c475c3e330540089c76fba80aa52042426f476b4714fced858a4d","CANONICAL_FACT","7d84283831c8100ae316a292cdbd18710f143d1a66523e55d0892f36f383c3af",null,"cu:5943854ce18c475c3e330540089c76fba80aa52042426f476b4714fced858a4d","cbd0b4cd90bafe02700a5712c43555d81ccc071e6b2f8d716418fcd8771588e6"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:wells-fargo-choice-60000-1000-90","cu:754c40c7f320eee113c7af5d19b6ff91d434d903546fcbae4a40b9f9ff29951d","CANONICAL_FACT","022fe0aeb9b389f3211a66a1febe51300d4f3842b74f22d81f565286f1dffbda",null,"cu:754c40c7f320eee113c7af5d19b6ff91d434d903546fcbae4a40b9f9ff29951d","37721266989580b0dd520fccbbb4706649e63450800c1e9e760267d878519015"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:wells-fargo-choice-60000-1000-90","cu:754c40c7f320eee113c7af5d19b6ff91d434d903546fcbae4a40b9f9ff29951d","CANONICAL_FACT","785f6bee72358d653931d36529fe29e2c0b232961cb49ebfde4cafc54e38adfa",null,"cu:754c40c7f320eee113c7af5d19b6ff91d434d903546fcbae4a40b9f9ff29951d","37721266989580b0dd520fccbbb4706649e63450800c1e9e760267d878519015"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-southwest-priority-60000-2000-90","cu:7ccc1e4fc6d64457cdd3bdffb846ff2db83eab12341dc2cf17558d7fcb321c2d","CANONICAL_FACT","995e3f98b78ebfbdf38c2adc9b9c5e89949c4b497fe1052652475be0643e7527",null,"cu:7ccc1e4fc6d64457cdd3bdffb846ff2db83eab12341dc2cf17558d7fcb321c2d","235700e40ceca3c4ff2a58e294156f6fe55e944b7fd277e893f64e7729589502"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-southwest-priority-60000-2000-90","cu:7ccc1e4fc6d64457cdd3bdffb846ff2db83eab12341dc2cf17558d7fcb321c2d","CANONICAL_FACT","dd1616f42cec7b6ed694b8e75f2fff362b30f637aaba6221d1a0069fe7d317a3",null,"cu:7ccc1e4fc6d64457cdd3bdffb846ff2db83eab12341dc2cf17558d7fcb321c2d","235700e40ceca3c4ff2a58e294156f6fe55e944b7fd277e893f64e7729589502"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-disney-inspire-300-instant","cu:837ed71c19d11ae08e6bfa10aee7ed074368afc5adf050381bcba70ef122b79f","CANONICAL_FACT","cc9b7aa0ecb9a4369c3bf07420f1fbdc5735aac26aacd4a8096e6ff64094ee70",null,"cu:837ed71c19d11ae08e6bfa10aee7ed074368afc5adf050381bcba70ef122b79f","ade2b311d544cc3ae35f440e52f75761f117c344d03865495a784ebb3d68e334"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-disney-inspire-300-instant","cu:837ed71c19d11ae08e6bfa10aee7ed074368afc5adf050381bcba70ef122b79f","CANONICAL_FACT","72474c5a95e56bbc4cab18abf788c537c3c55a57c02d0b2e6bb9f4a4034d518a",null,"cu:837ed71c19d11ae08e6bfa10aee7ed074368afc5adf050381bcba70ef122b79f","ade2b311d544cc3ae35f440e52f75761f117c344d03865495a784ebb3d68e334"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-disney-inspire-200-1000-90","cu:88056af3244a8360c771f3a50caf2fef011764457d1569767091a4746060cf62","CANONICAL_FACT","e89ac268fcf9f0ba3a154442727cb120108bccc8a587a84e870db1fa6dfd42e5",null,"cu:88056af3244a8360c771f3a50caf2fef011764457d1569767091a4746060cf62","1a7a08a3220a845019dc184a774481ce6c390e85088c5a174aa8ae5ea5760683"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-disney-inspire-200-1000-90","cu:88056af3244a8360c771f3a50caf2fef011764457d1569767091a4746060cf62","CANONICAL_FACT","11018f14002177e334dc755678f242bf450ae49e259968857252aedc9821367d",null,"cu:88056af3244a8360c771f3a50caf2fef011764457d1569767091a4746060cf62","1a7a08a3220a845019dc184a774481ce6c390e85088c5a174aa8ae5ea5760683"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:wells-fargo-choice-select-60000-3000-90","cu:882487bf010e17da65ad8e34b5aca20fd7e3f5f2326103cb42561048521c882c","CANONICAL_FACT","8480692c509e1791934318364abc448a3b827e73a3ef162515c4ecfebdd3f98a",null,"cu:882487bf010e17da65ad8e34b5aca20fd7e3f5f2326103cb42561048521c882c","7050a0e62b2492678ff6b077b97be017da645851d4abb3818fc747ec269accbd"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusJuly19Data.js#PUBLIC_WELCOME_BONUS_JULY_19_2026_RECORDS","src/modules/publicWelcomeBonusJuly19Data.js","$/@id=bonus:wells-fargo-choice-select-60000-3000-90","cu:882487bf010e17da65ad8e34b5aca20fd7e3f5f2326103cb42561048521c882c","CANONICAL_FACT","538295a753a249b89238990137754ac681e98dd99ed0b806ff62d1925487fdfd",null,"cu:882487bf010e17da65ad8e34b5aca20fd7e3f5f2326103cb42561048521c882c","7050a0e62b2492678ff6b077b97be017da645851d4abb3818fc747ec269accbd"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:bofa-business-advantage-customized-cash-500-5000-90","cu:8a9a0555479bfdbeab0b612897f3a044be8a73c0615a403f0ebcc425fcd2890d","CANONICAL_FACT","fca7eaffb15b843eff96e13588ac40ab6111815a815d8b0bec4c7d2127e3407c",null,"cu:8a9a0555479bfdbeab0b612897f3a044be8a73c0615a403f0ebcc425fcd2890d","c8df347816d4c9ca6d9b2d1502a2411dbb1272a1e2eb5cdfdc10baeafb3f3049"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:bofa-business-advantage-customized-cash-500-5000-90","cu:8a9a0555479bfdbeab0b612897f3a044be8a73c0615a403f0ebcc425fcd2890d","CANONICAL_FACT","d601f5618d1798589998418f99b378b6171c944df2bffea324007eaedd29faeb",null,"cu:8a9a0555479bfdbeab0b612897f3a044be8a73c0615a403f0ebcc425fcd2890d","c8df347816d4c9ca6d9b2d1502a2411dbb1272a1e2eb5cdfdc10baeafb3f3049"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-disney-visa-100-instant","cu:8a9a51b02b3d52adc49dbf4681479b7d4724551e836c8be82a727affc773ca21","CANONICAL_FACT","eee902903bb2402ab22c6e9adefc8fe0523a53918416a11e1e5c594ff36151dc",null,"cu:8a9a51b02b3d52adc49dbf4681479b7d4724551e836c8be82a727affc773ca21","597ef9074a932be97795287a48702a615264e6ba49325586d20a3a9c28753f67"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-disney-visa-100-instant","cu:8a9a51b02b3d52adc49dbf4681479b7d4724551e836c8be82a727affc773ca21","CANONICAL_FACT","24426693f221d3d85871b24e0e8be419ef2b974f022edc4d5dfa4330af1e59c7",null,"cu:8a9a51b02b3d52adc49dbf4681479b7d4724551e836c8be82a727affc773ca21","597ef9074a932be97795287a48702a615264e6ba49325586d20a3a9c28753f67"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-disney-premier-200-instant","cu:9cd6d4ba83808428070b128ebb9e32cd1c8c5ef7c976c4528fbbfb1caaa4cbba","CANONICAL_FACT","03273d8b38861d4206a989d5d802da0ee22f381925826811288de6e4e17d0c18",null,"cu:9cd6d4ba83808428070b128ebb9e32cd1c8c5ef7c976c4528fbbfb1caaa4cbba","9bf9983c973a091743d83c1c12e562eedec244059aea77ad00dc188fcff8c438"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-disney-premier-200-instant","cu:9cd6d4ba83808428070b128ebb9e32cd1c8c5ef7c976c4528fbbfb1caaa4cbba","CANONICAL_FACT","18defed9bde9cb8127f1c1b124073f1f5fb7a15e131035b6444a7fb87fed8c89",null,"cu:9cd6d4ba83808428070b128ebb9e32cd1c8c5ef7c976c4528fbbfb1caaa4cbba","9bf9983c973a091743d83c1c12e562eedec244059aea77ad00dc188fcff8c438"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-ink-business-preferred-100000-8000-90","cu:9d43cde7849054c850149bce700474511281fec8c4d038484074572653222bd6","CANONICAL_FACT","26a7b13903857442bc14b45a2ac9ecbd4e5799800628f797f7f28eb8cac44f04",null,"cu:9d43cde7849054c850149bce700474511281fec8c4d038484074572653222bd6","ca1c1e4e3077b9a4e945f439c57bd2ab8022616503792a3556556226ddd3386c"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-ink-business-preferred-100000-8000-90","cu:9d43cde7849054c850149bce700474511281fec8c4d038484074572653222bd6","CANONICAL_FACT","cead00981ae2e15be02d816df2fa5c1407741c20f57e583bee92a38a18de4691",null,"cu:9d43cde7849054c850149bce700474511281fec8c4d038484074572653222bd6","ca1c1e4e3077b9a4e945f439c57bd2ab8022616503792a3556556226ddd3386c"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["CANCELLATION_LINKS","collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS","src/modules/tabs/renewals/helpers.ts","$/spotify","cu:a44bbc342e5c414937e9a8629b6af8e2c13bd594d1b82bc719924885c8deb922","CANONICAL_FACT","218c42b99f10b928ba953b48971121ab0c646145d7cf99edf998b4a9d963139e",null,"cu:a44bbc342e5c414937e9a8629b6af8e2c13bd594d1b82bc719924885c8deb922","cfe21463dcdc057cb649dfc87d20f60d1908f9a5745c9e99733e87a625ea7553"],["CANCELLATION_LINKS","collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS","src/modules/tabs/renewals/helpers.ts","$/spotify","cu:a44bbc342e5c414937e9a8629b6af8e2c13bd594d1b82bc719924885c8deb922","CANONICAL_FACT","d66ef356f660e45152a9168a9041c4f448edefea928040f5bd7b5c0831a30a9c",null,"cu:a44bbc342e5c414937e9a8629b6af8e2c13bd594d1b82bc719924885c8deb922","cfe21463dcdc057cb649dfc87d20f60d1908f9a5745c9e99733e87a625ea7553"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-british-airways-75000-5000-90","cu:a6cd983699ff7c8d9740e9fb7b6e5d93223209cffb20884f7e7faed8b5937290","CANONICAL_FACT","a04c36241fd9e761639b7343df2437fb88dd4462f16185f40f4fa7cbbe7af9fd",null,"cu:a6cd983699ff7c8d9740e9fb7b6e5d93223209cffb20884f7e7faed8b5937290","486803ade1a892b9fb021bfde8154fbaa7d8bd6f1579b2e05b164eff28d6f22b"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-british-airways-75000-5000-90","cu:a6cd983699ff7c8d9740e9fb7b6e5d93223209cffb20884f7e7faed8b5937290","CANONICAL_FACT","b1a92c71e450a0aaac7d0b47958b45263d5441f3865f98eb68dcf3b051d764f1",null,"cu:a6cd983699ff7c8d9740e9fb7b6e5d93223209cffb20884f7e7faed8b5937290","486803ade1a892b9fb021bfde8154fbaa7d8bd6f1579b2e05b164eff28d6f22b"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["CANCELLATION_LINKS","collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS","src/modules/tabs/renewals/helpers.ts","$/youtube premium","cu:a9b967941c69de1687bf51921417deffe135b42d5c7051d24a106c91f1b0ab3c","CANONICAL_FACT","6ca8ee0ab57d455c1fe174ea5bf475147d1ea4e66b9512439699195daf9050c8",null,"cu:a9b967941c69de1687bf51921417deffe135b42d5c7051d24a106c91f1b0ab3c","db1ce3c066e88b803e9ec175f61917cf97d6bc953e96961809a5c24f1e55fbd5"],["CANCELLATION_LINKS","collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS","src/modules/tabs/renewals/helpers.ts","$/youtube premium","cu:a9b967941c69de1687bf51921417deffe135b42d5c7051d24a106c91f1b0ab3c","CANONICAL_FACT","0cf1ec1752053fa6b4b42979a45e81ee1f51984996f91d8f2076af110e23522f",null,"cu:a9b967941c69de1687bf51921417deffe135b42d5c7051d24a106c91f1b0ab3c","db1ce3c066e88b803e9ec175f61917cf97d6bc953e96961809a5c24f1e55fbd5"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-iberia-75000-5000-90","cu:b408fbf3481ad52e19f2e5ab76de630016110fd16d0718052fa31bedbfc8f638","CANONICAL_FACT","9f6ea311287d1312a3f77a8c385e61eae576e75dd6b832de6276f3555ff4b309",null,"cu:b408fbf3481ad52e19f2e5ab76de630016110fd16d0718052fa31bedbfc8f638","3b1f7d3e9514be57b0f390fc960559c5bdb68bdb835e005d5363ae56be8884cf"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-iberia-75000-5000-90","cu:b408fbf3481ad52e19f2e5ab76de630016110fd16d0718052fa31bedbfc8f638","CANONICAL_FACT","43020f0702e183ff3ffadf93646f4e4ffba37c6d1b3e44e7be4e67ee32fb37b3",null,"cu:b408fbf3481ad52e19f2e5ab76de630016110fd16d0718052fa31bedbfc8f638","3b1f7d3e9514be57b0f390fc960559c5bdb68bdb835e005d5363ae56be8884cf"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-disney-premier-100-500-90","cu:c3b5de62ad7c20b32b7997ceb8d977debaeac4e967c4a9be4a1e64287af54b32","CANONICAL_FACT","943c772820443323d4ec4de82b6f1309c341411ca86a1380919ada665eed5a77",null,"cu:c3b5de62ad7c20b32b7997ceb8d977debaeac4e967c4a9be4a1e64287af54b32","cb8a2d5ad1bcfc0fef37034997c14df7e560250301be19f80e6f4c9c7f7567aa"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-disney-premier-100-500-90","cu:c3b5de62ad7c20b32b7997ceb8d977debaeac4e967c4a9be4a1e64287af54b32","CANONICAL_FACT","4534501876459a2daf89f193f230589b298566c2953f16de678bfc808ed6ff64",null,"cu:c3b5de62ad7c20b32b7997ceb8d977debaeac4e967c4a9be4a1e64287af54b32","cb8a2d5ad1bcfc0fef37034997c14df7e560250301be19f80e6f4c9c7f7567aa"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:bofa-business-advantage-travel-50000-5000-90","cu:cd1d6833a5a88cce33949cf4d84e76bc72afc0e7bb0d4cecee0e6f9036993df3","CANONICAL_FACT","0a49f326fb6f3549396a28317ba3086a220924fa404fae8444eb5b58f3fd2542",null,"cu:cd1d6833a5a88cce33949cf4d84e76bc72afc0e7bb0d4cecee0e6f9036993df3","5a3e92b569e6ca838072819ac3adf1f3cd425bcaf6e10218ad8d286666e05097"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:bofa-business-advantage-travel-50000-5000-90","cu:cd1d6833a5a88cce33949cf4d84e76bc72afc0e7bb0d4cecee0e6f9036993df3","CANONICAL_FACT","7aa2092c64921180734f58fc6aba04a4fde9cc051ad88a3a0bdceed2bbe8253c",null,"cu:cd1d6833a5a88cce33949cf4d84e76bc72afc0e7bb0d4cecee0e6f9036993df3","5a3e92b569e6ca838072819ac3adf1f3cd425bcaf6e10218ad8d286666e05097"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-southwest-premier-55000-1500-90","cu:e42231ffc01484bf32727e86616a35a865152f7ea2d15c820f8ba14ef0659667","CANONICAL_FACT","879cd2f2cbaa97231ae29ee5a47a88a9560d02f0892f0ae154c4ecfcc8726b39",null,"cu:e42231ffc01484bf32727e86616a35a865152f7ea2d15c820f8ba14ef0659667","d6acaaa0378dd17db3b9f416d213aaa66af22fb3907f03c97ca3772cd8368f1d"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-southwest-premier-55000-1500-90","cu:e42231ffc01484bf32727e86616a35a865152f7ea2d15c820f8ba14ef0659667","CANONICAL_FACT","426086769c68f9502c4f8e582e66dad5d2ced65c487e40d411297515e90191aa",null,"cu:e42231ffc01484bf32727e86616a35a865152f7ea2d15c820f8ba14ef0659667","d6acaaa0378dd17db3b9f416d213aaa66af22fb3907f03c97ca3772cd8368f1d"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-prime-visa-150-instant","cu:fe0e038e8e3971ec8f4f61bf52a179fd58a657cf06389975b56d23700b28af22","CANONICAL_FACT","45f06c96569905fad006640ce5870a40fe42ba2c9a9b9ac80789e6ff89d75441",null,"cu:fe0e038e8e3971ec8f4f61bf52a179fd58a657cf06389975b56d23700b28af22","aadaa6777c8e236f518a4ce60a9923a3c7994e7a810b41d39e4dab2f7ac25f81"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-prime-visa-150-instant","cu:fe0e038e8e3971ec8f4f61bf52a179fd58a657cf06389975b56d23700b28af22","CANONICAL_FACT","a4610ede480e1c72782a49fc8d23466abcea1d10285928a22806760d2f8c5ef2",null,"cu:fe0e038e8e3971ec8f4f61bf52a179fd58a657cf06389975b56d23700b28af22","aadaa6777c8e236f518a4ce60a9923a3c7994e7a810b41d39e4dab2f7ac25f81"],["EVIDENCED_FACT_REFRESH"],["VALUE_HASH_CHANGED"],["evidence:retained-evidence-classification#d98b7df4a21981e36a84decc18b3c722ce49e92b6e354132a2a8d336e61443cf"]],
]);

const COLLAPSE_MAPPINGS = freeze([
  [["PUBLIC_WELCOME_BONUSES","payload:PUBLIC_WELCOME_BONUSES","public/data/catalog.json","$/@id=bonus:chase-sapphire-preferred-100000-5000-90","cu:03b3ee01a2e39adb2cd0d0ce05b80ec0a5ad78b7ce69187498dc9246e2422c16","DERIVED","2fb1cc23fc5fabc9e473ebf82d3f407602d60ce744b2425a18c1338f7da9c870",null,null,"378bdaf1b86da17eb484960508bef46d2b7eea98476c19490c742ef06d11d401"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#RETIRED_PUBLIC_WELCOME_BONUS_IDS","src/modules/publicWelcomeBonusCatalog.js","$/@value=bonus:chase-sapphire-preferred-100000-5000-90","cu:9721f19c8db8db6d69e8b2f8ad534574ba0cc934c743de88e0f77019e60986d2","CANONICAL_FACT","a18248295a183f917124deed239dc44b8d657a25bfe270fd0f09eca92a2aaf66",null,"cu:9721f19c8db8db6d69e8b2f8ad534574ba0cc934c743de88e0f77019e60986d2","995ef16f6b8c17e17f57df7609b5561071b6dbd0bdaa19a8598e30788efefd15"],["RECORD_TOMBSTONE"],["CANONICAL_TARGET_CHANGED","IDENTITY_CHANGED","ROLE_RECLASSIFIED","SEMANTIC_IDENTITY_CHANGED","VALUE_HASH_CHANGED"],[]],
  [["PUBLIC_WELCOME_BONUSES","payload:PUBLIC_WELCOME_BONUSES","site/data/catalog.json","$/@id=bonus:chase-sapphire-preferred-100000-5000-90","cu:eb76c3e61ad2b555072d761d79142d12b026d8f98e7e86933df41ce3e59da63a","DERIVED","2fb1cc23fc5fabc9e473ebf82d3f407602d60ce744b2425a18c1338f7da9c870",null,null,"378bdaf1b86da17eb484960508bef46d2b7eea98476c19490c742ef06d11d401"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#RETIRED_PUBLIC_WELCOME_BONUS_IDS","src/modules/publicWelcomeBonusCatalog.js","$/@value=bonus:chase-sapphire-preferred-100000-5000-90","cu:9721f19c8db8db6d69e8b2f8ad534574ba0cc934c743de88e0f77019e60986d2","CANONICAL_FACT","a18248295a183f917124deed239dc44b8d657a25bfe270fd0f09eca92a2aaf66",null,"cu:9721f19c8db8db6d69e8b2f8ad534574ba0cc934c743de88e0f77019e60986d2","995ef16f6b8c17e17f57df7609b5561071b6dbd0bdaa19a8598e30788efefd15"],["RECORD_TOMBSTONE"],["CANONICAL_TARGET_CHANGED","IDENTITY_CHANGED","ROLE_RECLASSIFIED","SEMANTIC_IDENTITY_CHANGED","VALUE_HASH_CHANGED"],[]],
  [["PUBLIC_WELCOME_BONUSES","payload:PUBLIC_WELCOME_BONUSES","public/data/catalog.json","$/@id=bonus:chase-world-of-hyatt-business-60000-5000-90","cu:8b8075e658117b679958e2bd37878a4a62122c5f16d2a3512ef224a4587168e8","DERIVED","79bcdf160d3964f0bd74174500c7b7665a06a196aa157a5ab694a73fe577f41e",null,null,"2b21dc356fa213af3455d55d2089f662daf2825ce57841f6ac27a2147333b3de"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#RETIRED_PUBLIC_WELCOME_BONUS_IDS","src/modules/publicWelcomeBonusCatalog.js","$/@value=bonus:chase-world-of-hyatt-business-60000-5000-90","cu:46776e72a8379beed36e3c482ddc4b9c2e1d85850378a8f768750e4265692773","CANONICAL_FACT","30f740212e1453f4446575100ac5d98704371050bed2866b6e7ec89c2e47b5b0",null,"cu:46776e72a8379beed36e3c482ddc4b9c2e1d85850378a8f768750e4265692773","e529038d7e0d41653b3a9e837efc98cb91192a1cd1a9927b0ecc79b40b79c824"],["RECORD_TOMBSTONE"],["CANONICAL_TARGET_CHANGED","IDENTITY_CHANGED","ROLE_RECLASSIFIED","SEMANTIC_IDENTITY_CHANGED","VALUE_HASH_CHANGED"],[]],
  [["PUBLIC_WELCOME_BONUSES","payload:PUBLIC_WELCOME_BONUSES","site/data/catalog.json","$/@id=bonus:chase-world-of-hyatt-business-60000-5000-90","cu:244e29bb18bd5e98ed3052b5427dfb7ba3496379bca937b6ff77b617b457c478","DERIVED","79bcdf160d3964f0bd74174500c7b7665a06a196aa157a5ab694a73fe577f41e",null,null,"2b21dc356fa213af3455d55d2089f662daf2825ce57841f6ac27a2147333b3de"],["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#RETIRED_PUBLIC_WELCOME_BONUS_IDS","src/modules/publicWelcomeBonusCatalog.js","$/@value=bonus:chase-world-of-hyatt-business-60000-5000-90","cu:46776e72a8379beed36e3c482ddc4b9c2e1d85850378a8f768750e4265692773","CANONICAL_FACT","30f740212e1453f4446575100ac5d98704371050bed2866b6e7ec89c2e47b5b0",null,"cu:46776e72a8379beed36e3c482ddc4b9c2e1d85850378a8f768750e4265692773","e529038d7e0d41653b3a9e837efc98cb91192a1cd1a9927b0ecc79b40b79c824"],["RECORD_TOMBSTONE"],["CANONICAL_TARGET_CHANGED","IDENTITY_CHANGED","ROLE_RECLASSIFIED","SEMANTIC_IDENTITY_CHANGED","VALUE_HASH_CHANGED"],[]],
]);

const ADDITIONS = freeze([
  [["PUBLIC_WELCOME_BONUSES","payload:PUBLIC_WELCOME_BONUSES","site/data/catalog.json","$/@id=bonus:chase-sapphire-preferred-75000-5000-90","cu:4a6660b497d093c217b34bdcfacb39a50666e72499c71905ceace09c34bf2ecc","DERIVED","3b9c1d5dfa48eb458afb64aef419829149685bec4e95ae19e1eee945ed2e2fcc",null,null,"5e89f7fcc2628b33bb6abdfeaaa72e56ebf32418ce957ca16ee92f49f0058e45"],"NEW_DERIVED_DELIVERY_UNIT"],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#RETIRED_PUBLIC_WELCOME_BONUS_ID_SET","src/modules/publicWelcomeBonusCatalog.js","$/@value=bonus:chase-sapphire-preferred-100000-5000-90","cu:a6f91fe579aaf587ff2b402227acbd4df8825873f7e6a29a3c346bcf2862c34e","DERIVED","a18248295a183f917124deed239dc44b8d657a25bfe270fd0f09eca92a2aaf66",null,null,"ec047aa24d78749508ec05cc3e1a242c1d143445efb495b2fe00d7ac6296c405"],"NEW_DERIVED_DELIVERY_UNIT"],
  [["PUBLIC_WELCOME_BONUSES","payload:PUBLIC_WELCOME_BONUSES","public/data/catalog.json","$/@id=bonus:chase-world-of-hyatt-business-70000-7000-90","cu:adcfd7c9df77f69bd8aa5b953ee7d31e6c43c69c2882331ad4250fd5ad8dce01","DERIVED","2e852249441d080f846a9af242546970f30cba8a69e2bbbad38f59512e533b93",null,null,"d589ead16e8db2fc285edc723582c305fbf34ea1a96e0a12c74985df0e490955"],"NEW_DERIVED_DELIVERY_UNIT"],
  [["PUBLIC_WELCOME_BONUSES","payload:PUBLIC_WELCOME_BONUSES","site/data/catalog.json","$/@id=bonus:chase-world-of-hyatt-business-70000-7000-90","cu:c1f8c61a98980227c7f69c53194c350652fbb2b4eb6d3920e930758d78031fb6","DERIVED","2e852249441d080f846a9af242546970f30cba8a69e2bbbad38f59512e533b93",null,null,"d589ead16e8db2fc285edc723582c305fbf34ea1a96e0a12c74985df0e490955"],"NEW_DERIVED_DELIVERY_UNIT"],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#RETIRED_PUBLIC_WELCOME_BONUS_ID_SET","src/modules/publicWelcomeBonusCatalog.js","$/@value=bonus:chase-world-of-hyatt-business-60000-5000-90","cu:e135c2c03675b9c1487198384e06e11d9ddec49ae2dcf385fcf9b71c250670c7","DERIVED","30f740212e1453f4446575100ac5d98704371050bed2866b6e7ec89c2e47b5b0",null,null,"864fc433dfd6eb572c598ebe7889cc78d0db116d4cdf78095c49765ecdcc3d1d"],"NEW_DERIVED_DELIVERY_UNIT"],
  [["PUBLIC_WELCOME_BONUSES","payload:PUBLIC_WELCOME_BONUSES","public/data/catalog.json","$/@id=bonus:chase-sapphire-preferred-75000-5000-90","cu:fdbdafb2921f3d8b779ec2aff3dc920f89c84f2cac020a77c0454187f4a7953c","DERIVED","3b9c1d5dfa48eb458afb64aef419829149685bec4e95ae19e1eee945ed2e2fcc",null,null,"5e89f7fcc2628b33bb6abdfeaaa72e56ebf32418ce957ca16ee92f49f0058e45"],"NEW_DERIVED_DELIVERY_UNIT"],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusCatalog.js#BUNDLED_PUBLIC_WELCOME_BONUSES","src/modules/publicWelcomeBonusCatalog.js","$/@id=bonus:chase-sapphire-preferred-75000-5000-90","cu:17eefca445f49ffc0a32e412f837accd43698ba12e38ba36908eb93891ecdcb6","CANONICAL_FACT","bd1cd33604468bf8f131195705fe824a2cc2b6271dddc9e53acdb7764dfae1d4",null,"cu:17eefca445f49ffc0a32e412f837accd43698ba12e38ba36908eb93891ecdcb6","99242651e103cefd6a5ea8756f431a84023f631fc85fca9e5dc7330e437a40b3"],"NEW_SUPERSEDING_RECORD"],
  [["PUBLIC_WELCOME_BONUSES","table:src/modules/publicWelcomeBonusExpansionData.js#PUBLIC_WELCOME_BONUS_EXPANSION_RECORDS","src/modules/publicWelcomeBonusExpansionData.js","$/@id=bonus:chase-world-of-hyatt-business-70000-7000-90","cu:ec42779cecfc5deef5f5b2d1dd776bf38a406efa7c94e268d31186aa41697c15","CANONICAL_FACT","c6e03d1453f8a71c96041a74fde812dfe8b494768fe738b8f25b6d898bb0d5f9",null,"cu:ec42779cecfc5deef5f5b2d1dd776bf38a406efa7c94e268d31186aa41697c15","1859dd63a138cf5324f57052c8ef2c0bc54609a8f65cbd226f19151e513d4032"],"NEW_SUPERSEDING_RECORD"],
]);

const DELISTED_ENTITIES = freeze([
  ["CATALOG_SOURCE_COVERAGE_BASELINE","input:catalog/evidence/source-coverage-baseline.json","catalog/evidence/source-coverage-baseline.json","$/sections/PUBLIC_WELCOME_BONUSES/rowIds/@value=bonus:chase-sapphire-preferred-100000-5000-90","bonus:chase-sapphire-preferred-100000-5000-90"],
  ["CATALOG_SOURCE_COVERAGE_BASELINE","input:catalog/evidence/source-coverage-baseline.json","catalog/evidence/source-coverage-baseline.json","$/sections/PUBLIC_WELCOME_BONUSES/rowIds/@value=bonus:chase-world-of-hyatt-business-60000-5000-90","bonus:chase-world-of-hyatt-business-60000-5000-90"],
  ["PUBLIC_WELCOME_BONUSES","module:src/modules/publicWelcomeBonusCatalog.js","src/modules/publicWelcomeBonusCatalog.js","$module/declaration=BUNDLED_PUBLIC_WELCOME_BONUSES/@id=bonus:chase-sapphire-preferred-100000-5000-90","bonus:chase-sapphire-preferred-100000-5000-90"],
]);

function stable(value) {
  if (Array.isArray(value)) return "[" + value.map(stable).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + stable(value[k])).join(",") + "}";
  return JSON.stringify(value);
}
function endpoint(e) {
  return [e?.surfaceId, e?.signal, e?.origin, e?.entityPath, e?.coverageUnitId, e?.role, e?.valueHash, e?.canonicalSignal, e?.canonicalUnitId, e?.semanticIdentityHash];
}
function mapping(m) {
  return [endpoint(m?.source), endpoint(m?.target), m?.reasons, m?.changeKinds,
    typeof m?.rationale === "string" ? m.rationale.match(/\bevidence:[a-z0-9][a-z0-9.-]*#[a-f0-9]{64}\b/g) || [] : []];
}
function sameSet(actual, expected) {
  return Array.isArray(actual) && stable(actual.map(stable).sort()) === stable(expected.map(stable).sort());
}
export function validateRecordSupersessionAuthorization(artifact) {
  if(artifact?.supersessionId===V19_8_ID)return validateFullOwnedBonusAuthorization(artifact);
  if (artifact?.supersessionId === V19_7_ID) return validateNextBonusAuthorization(artifact);
  if (artifact?.supersessionId === V19_6_ID) return validateConsolidatedBonusAuthorization(artifact);
  if (artifact?.supersessionId === V19_5_ID) return validateMaterialRecordRefreshAuthorization(artifact);
  if (artifact?.supersessionId === V19_3_ID) return validateRefreshSupersessionAuthorization(artifact);
  const errors = [];
  if (artifact?.supersessionId !== "catalog-record-supersession-v19.2") return ["RECORD_SUPERSESSION_AUTHORIZATION_UNKNOWN"];
  if (stable(artifact.selector) !== stable(RECORD_SELECTOR)) errors.push("RECORD_SUPERSESSION_HISTORICAL_SELECTOR_BINDING_MISMATCH");
  if (!sameSet(artifact.supersessions, RECORD_PAIRS)) errors.push("RECORD_SUPERSESSION_EXACT_PAIRS_OR_EVIDENCE_MISMATCH");
  return errors;
}
const REFRESH_V29_IDENTITIES = freeze([
  {
    "source": {
      "surfaceId": "CANCELLATION_LINKS",
      "coverageUnitId": "cu:1b888d0f76697f4043951f5864f62d4469fc6be853ff6b663639f67a94c64725",
      "signal": "collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS",
      "origin": "src/modules/tabs/renewals/helpers.ts",
      "entityPath": "$/the athletic",
      "role": "CANONICAL_FACT",
      "canonicalSignal": null,
      "canonicalUnitId": "cu:1b888d0f76697f4043951f5864f62d4469fc6be853ff6b663639f67a94c64725",
      "semanticIdentityHash": "2fdd1aa2f81fed561109378151ee99afa15b0df6addd81674885fbc4f1d563bb",
      "valueHash": "9a129addc7ae2c349e315786a3c613b217a8e07faccf7737cb039bd924b13f54"
    },
    "target": {
      "surfaceId": "CANCELLATION_LINKS",
      "coverageUnitId": "cu:1b888d0f76697f4043951f5864f62d4469fc6be853ff6b663639f67a94c64725",
      "signal": "collection:src/modules/tabs/renewals/helpers.ts#CANCELLATION_LINKS",
      "origin": "src/modules/tabs/renewals/helpers.ts",
      "entityPath": "$/the athletic",
      "role": "CANONICAL_FACT",
      "canonicalSignal": null,
      "canonicalUnitId": "cu:1b888d0f76697f4043951f5864f62d4469fc6be853ff6b663639f67a94c64725",
      "semanticIdentityHash": "2fdd1aa2f81fed561109378151ee99afa15b0df6addd81674885fbc4f1d563bb",
      "valueHash": "d6f6b05f3213f3ab505dafc3b914ee4bb2946aef73b134fe16d2ce2000a9d50c"
    },
    "changeKinds": [
      "VALUE_HASH_CHANGED"
    ],
    "reasons": [
      "EVIDENCED_FACT_REFRESH"
    ],
    "rationale": "Same product identity; exact retained official bytes prove the corrected value in evidence:athletic-retained-correction#f085475e2e29bd52f73f99b2c1ee4b794d7d09fa6765888e27e51f46a1a8f432."
  },
  {
    "source": {
      "surfaceId": "REWARDS_CATALOG",
      "coverageUnitId": "cu:b3d8bc4bfa2d6ffe6c03a45da0a18bd5d1c5c351fe96678b3380b25dfc537fa9",
      "signal": "collection:src/modules/rewardsCatalog.js#REWARDS_CATALOG",
      "origin": "src/modules/rewardsCatalog.js",
      "entityPath": "$/L.L.Bean Mastercard",
      "role": "CANONICAL_FACT",
      "canonicalSignal": null,
      "canonicalUnitId": "cu:b3d8bc4bfa2d6ffe6c03a45da0a18bd5d1c5c351fe96678b3380b25dfc537fa9",
      "semanticIdentityHash": "efcf2ccecf4b2d487482e9404be10b09e03dcbf6ea4d8ca372039a7872a15241",
      "valueHash": "b7ea3d697c301111f756466913da0bcd5e8e2a18cf96293da520003195ded87d"
    },
    "target": {
      "surfaceId": "REWARDS_CATALOG",
      "coverageUnitId": "cu:b3d8bc4bfa2d6ffe6c03a45da0a18bd5d1c5c351fe96678b3380b25dfc537fa9",
      "signal": "collection:src/modules/rewardsCatalog.js#REWARDS_CATALOG",
      "origin": "src/modules/rewardsCatalog.js",
      "entityPath": "$/L.L.Bean Mastercard",
      "role": "CANONICAL_FACT",
      "canonicalSignal": null,
      "canonicalUnitId": "cu:b3d8bc4bfa2d6ffe6c03a45da0a18bd5d1c5c351fe96678b3380b25dfc537fa9",
      "semanticIdentityHash": "efcf2ccecf4b2d487482e9404be10b09e03dcbf6ea4d8ca372039a7872a15241",
      "valueHash": "f7d10fa4c96805e5970c4aa169b8feb0e2d7c249ce1d32b4d865faec3fa2037b"
    },
    "changeKinds": [
      "VALUE_HASH_CHANGED"
    ],
    "reasons": [
      "EVIDENCED_FACT_REFRESH"
    ],
    "rationale": "Same product identity; exact retained official bytes prove the corrected value in evidence:llbean-retained-correction#0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909."
  },
  {
    "source": {
      "surfaceId": "ROTATING_CATEGORIES",
      "coverageUnitId": "cu:e33b0608db8bd5c0441926e32b8f68c21f0baec89a4934e1d1f79f88465ecfa6",
      "signal": "logical:ROTATING_CATEGORIES",
      "origin": "public/data/catalog.json#REWARDS_CATALOG",
      "entityPath": "$/L.L.Bean Mastercard",
      "role": "CANONICAL_FACT",
      "canonicalSignal": null,
      "canonicalUnitId": "cu:e33b0608db8bd5c0441926e32b8f68c21f0baec89a4934e1d1f79f88465ecfa6",
      "semanticIdentityHash": "72c9fda494e18f6e4f91c2c4f65ec5bfb0baa30d8fcc1ec595b2470c3e36c159",
      "valueHash": "a7f828f4a97da0cb162e07af6c3abeafd6b310d082d4210545944219f7ada2e4"
    },
    "target": {
      "surfaceId": "ROTATING_CATEGORIES",
      "coverageUnitId": "cu:e33b0608db8bd5c0441926e32b8f68c21f0baec89a4934e1d1f79f88465ecfa6",
      "signal": "logical:ROTATING_CATEGORIES",
      "origin": "public/data/catalog.json#REWARDS_CATALOG",
      "entityPath": "$/L.L.Bean Mastercard",
      "role": "CANONICAL_FACT",
      "canonicalSignal": null,
      "canonicalUnitId": "cu:e33b0608db8bd5c0441926e32b8f68c21f0baec89a4934e1d1f79f88465ecfa6",
      "semanticIdentityHash": "72c9fda494e18f6e4f91c2c4f65ec5bfb0baa30d8fcc1ec595b2470c3e36c159",
      "valueHash": "0dded115ee2c90190e138e16084587e0d6a31d68432b07c6beaf9c59fd23d1fe"
    },
    "changeKinds": [
      "VALUE_HASH_CHANGED"
    ],
    "reasons": [
      "EVIDENCED_FACT_REFRESH"
    ],
    "rationale": "Same product identity; exact retained official bytes prove the corrected value in evidence:llbean-retained-correction#0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909."
  }
]);
export function validateCensusSupersessionAuthorization(artifact) {
  if (artifact?.migrationId === V53_ID) return validateDailyCatalogCensusAuthorization(artifact);
  if (artifact?.migrationId === V54_ID) return validateRecordedLimitsCensusAuthorization(artifact);
  if ([V50_ID, V51_ID, V52_ID].includes(artifact?.migrationId)) return validateAcquisitionPolicyCensusAuthorization(artifact);
  if (artifact?.migrationId === V49_ID) return validateFinitePilotCensusAuthorization(artifact);
  if (artifact?.migrationId === V48_ID) return validateFreshnessPolicyCensusAuthorization(artifact);
  if (artifact?.migrationId === V47_ID) return validateGitHubCloseoutCensusAuthorization(artifact);
  if(artifact.migrationId===V46_ID)return validateFullOwnedBonusAuthorization(artifact);
  if (artifact.migrationId === V45_ID) return validateReservationPointsAuthorization(artifact);
  if (artifact.migrationId === V44_ID) return validateNextBonusAuthorization(artifact);
  if (artifact.migrationId === V43_ID) return validateConsolidatedBonusAuthorization(artifact);
  if (artifact.migrationId === V42_ID) return validateMaterialBonusCensusAuthorization(artifact);
  if (artifact.migrationId === V41_ID) return validateSourceCensusRefreshAuthorization(artifact);
  if (artifact.migrationId === V40_ID) return validatePublishedCensusRefreshAuthorization(artifact);
  if (artifact.migrationId === V39_ID) return validateCensusRefreshAuthorization(artifact);
  if (artifact.migrationId === "catalog-census-role-migration-v29.1") {
    return artifact.artifactCanonicalHash === "3cab6792974dbd04059eed07bc8c857a24285f489f56e7f51ebc1b933e764cc3"
      && artifact.schemaVersion === 4
      && artifact.sourceSnapshot?.sourceCommit === "1ffcce0c94bf7e104f059f039253aa2ae7b4fa82"
      && sameSet(artifact.identityMappings, REFRESH_V29_IDENTITIES)
      && artifact.collapseMappings?.length === 0 && artifact.additions?.length === 0
      && artifact.delistedEntities === undefined
      ? [] : ["FACT_REFRESH_EXACT_AUTHORIZATION_MISMATCH"];
  }
  const errors = [];
  const explicit = [...(artifact.identityMappings || []), ...(artifact.collapseMappings || [])];
  const usesSupersession = explicit.some(m => m?.reasons?.some(r => ["RECORD_TOMBSTONE", "EVIDENCED_FACT_REFRESH"].includes(r)))
    || artifact.additions?.some(a => a?.reason === "NEW_SUPERSEDING_RECORD")
    || artifact.delistedEntities !== undefined;
  if (artifact.migrationId !== "catalog-census-role-migration-v28.1") {
    return usesSupersession ? ["SUPERSESSION_AUTHORIZATION_UNKNOWN"] : [];
  }
  if (artifact.schemaVersion !== 5) errors.push("SUPERSESSION_SCHEMA_5_REQUIRED");
  if (!sameSet(artifact.identityMappings?.map(mapping), IDENTITY_MAPPINGS)) errors.push("SUPERSESSION_EXACT_IDENTITY_OR_EVIDENCE_MISMATCH");
  if (!sameSet(artifact.collapseMappings?.map(mapping), COLLAPSE_MAPPINGS)) errors.push("SUPERSESSION_EXACT_COLLAPSE_MISMATCH");
  if (!sameSet(artifact.additions?.map(a => [endpoint(a.target), a.reason]), ADDITIONS)) errors.push("SUPERSESSION_EXACT_ADDITIONS_MISMATCH");
  if (!sameSet(artifact.delistedEntities?.map(e => [e.surfaceId, e.signal, e.origin, e.entityPath, e.retiredRecordId]), DELISTED_ENTITIES)) errors.push("SUPERSESSION_EXACT_HISTORICAL_DELISTINGS_MISMATCH");
  return errors;
}
