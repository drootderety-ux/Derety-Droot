/**
 * Bot/preview-user-agent filter (owner review item 9): link-preview bots and
 * crawlers must not inflate viewCount or write VIEW events. Match is a
 * substring test against the user agent — the list covers the common
 * crawlers and link-preview fetchers; the empty/absent UA (most real
 * browsers send one) is treated as a bot conservatively for counting
 * purposes.
 */

const BOT_MARKERS = [
  "bot",
  "crawler",
  "spider",
  "slurp",
  "crawl",
  "facebookexternalhit",
  "facebookplatform",
  "slack",
  "discord",
  "telegrambot",
  "whatsapp",
  "linkpreview",
  "embedly",
  "quora link preview",
  "outbrain",
  "vkshare",
  "twitterbot",
  "linkedinbot",
  "skypeuripreview",
  "mattermost",
  "preview",
  "fetcher",
  "headlesschrome",
  "phantomjs",
  "curl/",
  "wget",
  "python-requests",
  "axios/",
  "googlegenerateimages", // Google's image generation preview fetcher — already covered by "bot", kept for explicitness
] as const;

/** True when the user agent looks like a bot, crawler, or link-preview fetcher. */
export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent || userAgent.trim().length === 0) return true;
  const lower = userAgent.toLowerCase();
  return BOT_MARKERS.some((marker) => lower.includes(marker));
}
