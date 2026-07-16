# Catalyst Cash Social Media Kit

Current, platform-ready Catalyst Cash profile images and banners. Start here when updating any social account.

Generated: July 16, 2026

Rebuild: `node docs/marketing/social-media-kit/generate.mjs`

## Quick upload guide

| Platform | Profile image | Banner or cover |
| --- | --- | --- |
| X | `profiles/x-profile-400x400.png` | `banners/x-header-1500x500.png` |
| LinkedIn Company Page | `profiles/linkedin-company-logo-400x400.png` | `banners/linkedin-company-cover-4200x700.jpg` |
| LinkedIn founder profile | Keep a real headshot | `banners/linkedin-founder-banner-1584x396.png` |
| YouTube | `profiles/youtube-profile-800x800.png` | `banners/youtube-channel-banner-2560x1440.jpg` |
| Facebook Page | `profiles/facebook-page-profile-320x320.png` | `banners/facebook-cover-851x315.jpg` |
| Facebook Page, high-density alternative | Same profile image | `banners/facebook-cover-retina-1702x630.png` |
| Instagram | `profiles/instagram-profile-1080x1080.png` | No profile banner |
| Threads | `profiles/threads-profile-1080x1080.png` | No profile banner |
| TikTok | `profiles/tiktok-profile-1080x1080.png` | No profile banner |
| Reddit community | `profiles/reddit-community-icon-512x512.png` | `banners/reddit-community-banner-1080x128.png` |
| Discord server | `profiles/discord-server-icon-512x512.png` | `banners/discord-server-banner-960x540.png` |
| Bluesky | `profiles/bluesky-profile-1000x1000.png` | `banners/bluesky-profile-banner-1500x500.png` |
| Pinterest Business | `profiles/pinterest-profile-600x600.png` | `banners/pinterest-profile-cover-1600x900.jpg` |
| Mastodon | `profiles/mastodon-profile-400x400.png` | `banners/mastodon-profile-header-1500x500.png` |

Also included:

- `profiles/universal-profile-1024x1024.png`: high-resolution circular-safe fallback.
- `profiles/youtube-video-watermark-150x150.png`: optional YouTube video watermark.
- `PREVIEW-banners-do-not-upload.jpg`: contact sheet for reviewing every banner.
- `PREVIEW-profiles-do-not-upload.png`: contact sheet for reviewing profile exports.
- `manifest.json`: machine-readable dimensions and filenames.

## Strategy used

- Profile exports use the high-resolution neon Catalyst mark from `assets/icon.png` with generous circular-crop safety. Banner wordmarks use `public/icon-512.png`; the glass App Store icon is intentionally not used in this social kit.
- Every banner leads with one customer outcome instead of a feature list.
- Text and product UI stay inside each platform's practical safe area.
- The current Money Snapshot UI supports the message without obscuring it.
- Discord's banner intentionally has no logo or text because Discord recommends subtle brand imagery and a clear top area.
- The LinkedIn founder banner is provided for a personal profile, but the profile photo should remain a recognizable human headshot.

## Platform notes

- X officially recommends 400×400 profile images and 1500×500 headers. It may crop roughly 60 pixels from the top and bottom, so essential content is centered.
- LinkedIn currently recommends a 400×400 Page logo and a 4200×700 Page cover. Important content is centered and kept away from the lower-right edge.
- YouTube recommends 2560×1440 channel art with all essential text and logos inside the centered 1235×338 safe area.
- Facebook recommends a 320×320 Page profile image and an 851×315 cover for fast loading. The left side is kept less important because the profile image may overlap it.
- Reddit recommends a 1080×128 community banner.
- Discord recommends a 960×540 server banner, a simple top 48 pixels, and no text or logo in the banner itself.
- Pinterest recommends a horizontal 16:9 Business profile cover of at least 800×450.

## First-party references

- X: https://help.x.com/en/managing-your-account/common-issues-when-uploading-profile-photo
- LinkedIn: https://www.linkedin.com/help/linkedin/answer/a563309
- YouTube: https://support.google.com/youtube/answer/10456525
- Facebook: https://www.facebook.com/help/125379114252045
- Reddit: https://support.reddithelp.com/hc/en-us/articles/15484339588884-Banner
- Discord: https://support.discord.com/hc/en-us/articles/360028716472-Server-Banners
- Pinterest: https://help.pinterest.com/en/business/article/personalize-your-profile

## Source and regeneration

The renderer lives in `source/social-media-kit.html`. It uses `assets/icon.png` for profile exports, `public/icon-512.png` for banner wordmarks, and the current website Money Snapshot screenshot at `site/img/shots/home.png`.

When the logo or website screenshot changes:

1. Update the source assets.
2. Run `node docs/marketing/social-media-kit/generate.mjs`.
3. Review both `PREVIEW-*` contact sheets.
4. Upload only files inside `profiles/` and `banners/`.
