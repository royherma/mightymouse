import { CONFIG } from '../../../shared/config'

const APP_SITES: ReadonlyArray<[RegExp, string, string?]> = [
  [/gmail/i, 'Gmail', 'mail.google.com'],
  [/calendar/i, 'Google Calendar', 'calendar.google.com'],
  [/drive/i, 'Google Drive', 'drive.google.com'],
  [/^gsc$|search.?console/i, 'Search Console', 'search.google.com'],
  [/gcloud/i, 'Google Cloud', 'cloud.google.com'],
  [/sentry/i, 'Sentry', 'sentry.io'],
  [/supabase/i, 'Supabase', 'supabase.com'],
  [/stripe/i, 'Stripe', 'stripe.com'],
  [/mercury/i, 'Mercury', 'mercury.com'],
  [/meta.?ads|facebook/i, 'Meta Ads', 'facebook.com'],
  [/cloudflare/i, 'Cloudflare', 'cloudflare.com'],
  [/amplitude/i, 'Amplitude', 'amplitude.com'],
  [/zoho/i, 'Zoho Mail', 'zoho.com'],
  [/postsyncer/i, 'PostSyncer', 'postsyncer.com'],
  [/xcode/i, 'Xcode', 'developer.apple.com'],
  [/github/i, 'GitHub', 'github.com'],
  [/slack/i, 'Slack', 'slack.com'],
  [/linear/i, 'Linear', 'linear.app'],
  [/notion/i, 'Notion', 'notion.so'],
  [/figma/i, 'Figma', 'figma.com'],
  [/claude.?docs/i, 'Claude Docs', 'claude.ai'],
  [/mightymouse/i, CONFIG.PRODUCT_NAME, CONFIG.WEB_URL],
  [/^cua/i, 'Computer use']
]

function siteUrl(site: string | undefined): string | undefined {
  return site && (site.startsWith('http') ? site : `https://${site}`)
}

export function appLook(name: string): { label: string; site?: string } {
  const hit = APP_SITES.find(([re]) => re.test(name))
  if (hit) return { label: hit[1], site: siteUrl(hit[2]) }
  const words = name.replace(/^(claude_ai_|claude\.ai |plugin_)/, '').replace(/[_-]+/g, ' ').trim()
  return { label: words.charAt(0).toUpperCase() + words.slice(1) }
}
