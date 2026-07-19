import { GUIDE_CONTENT_CSS } from "./guideContentStyles.js";
import { GUIDE_DETAIL_CSS } from "./guideDetailStyles.js";
import { renderGuideThemeCss } from "./guideThemeStyles.js";

export function renderGuideCss() {
  return renderGuideThemeCss() + GUIDE_CONTENT_CSS + GUIDE_DETAIL_CSS;
}
