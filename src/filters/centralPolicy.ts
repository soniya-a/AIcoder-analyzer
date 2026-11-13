// Centrally maintained, version-controlled administrator-owned focus policy definition.
// AI Coder Analyzer - Strict Focus Policy v2026.11.1

export const CENTRAL_POLICY_VERSION = '2026.11.1'

export interface ApprovedDomainEntry {
  domain: string
  label: string
  note: string
}

export interface ApprovedWebsiteCategory {
  category: string
  description: string
  domains: ApprovedDomainEntry[]
}

export interface BlockedWebsiteEntry {
  domain: string
  label: string
  category: string
}

export interface RestrictedAppEntry {
  id: string
  name: string
  executable: string
  mode: 'enforce_block' | 'detect_only'
}

export interface ProtectedProcessEntry {
  name: string
  executable: string
  purpose: string
}

export const APPROVED_WEBSITE_CATEGORIES: ApprovedWebsiteCategory[] = [
  {
    category: 'AI & LLM Assistants',
    description: 'Approved AI coding assistants, models, and authentication endpoints',
    domains: [
      { domain: 'chatgpt.com', label: 'ChatGPT', note: 'AI Assistant' },
      { domain: 'chat.openai.com', label: 'ChatGPT (Legacy)', note: 'OpenAI Chat' },
      { domain: 'gemini.google.com', label: 'Google Gemini', note: 'AI Assistant' },
      { domain: 'claude.ai', label: 'Claude', note: 'Anthropic AI' },
      { domain: 'oaistatic.com', label: 'OpenAI Static Assets', note: 'Auth & Assets' },
      { domain: 'oaiusercontent.com', label: 'OpenAI User Content', note: 'Assets' },
      { domain: 'auth0.openai.com', label: 'OpenAI Authentication', note: 'Auth endpoint' },
      { domain: 'accounts.google.com', label: 'Google Accounts', note: 'Auth endpoint' },
      { domain: 'apis.google.com', label: 'Google APIs', note: 'Auth & Gemini API' },
      { domain: 'gstatic.com', label: 'Google Static Assets', note: 'Core assets' },
      { domain: 'googleusercontent.com', label: 'Google User Content', note: 'Gemini assets' },
      { domain: 'anthropic.com', label: 'Anthropic Services', note: 'Claude API/assets' },
    ],
  },
  {
    category: 'Search Engines',
    description: 'Technical query search engines (video platforms remain blocked)',
    domains: [
      { domain: 'google.com', label: 'Google Search', note: 'Search engine' },
      { domain: 'www.google.com', label: 'Google Search (WWW)', note: 'Search engine' },
      { domain: 'google.co.in', label: 'Google Search (India)', note: 'Search engine' },
      { domain: 'bing.com', label: 'Bing Search', note: 'Search engine' },
      { domain: 'www.bing.com', label: 'Bing Search (WWW)', note: 'Search engine' },
    ],
  },
  {
    category: 'Software Development & Package Registries',
    description: 'Version control, developer documentation, and package repositories',
    domains: [
      { domain: 'github.com', label: 'GitHub', note: 'Git repositories' },
      { domain: 'gitlab.com', label: 'GitLab', note: 'Git repositories' },
      { domain: 'bitbucket.org', label: 'Bitbucket', note: 'Git repositories' },
      { domain: 'stackoverflow.com', label: 'Stack Overflow', note: 'Q&A' },
      { domain: 'stackexchange.com', label: 'Stack Exchange', note: 'Technical Q&A' },
      { domain: 'developer.mozilla.org', label: 'MDN Web Docs', note: 'Web documentation' },
      { domain: 'docs.python.org', label: 'Python Documentation', note: 'Python docs' },
      { domain: 'pypi.org', label: 'PyPI', note: 'Python Package Index' },
      { domain: 'npmjs.com', label: 'npm Registry', note: 'Node.js packages' },
      { domain: 'nodejs.org', label: 'Node.js Docs', note: 'Node.js runtime' },
      { domain: 'learn.microsoft.com', label: 'Microsoft Learn', note: 'Technical docs' },
      { domain: 'developer.chrome.com', label: 'Chrome Developers', note: 'Extension docs' },
    ],
  },
  {
    category: 'Learning, Data Science & Machine Learning',
    description: 'Courses, ML frameworks, and compute environments',
    domains: [
      { domain: 'coursera.org', label: 'Coursera', note: 'Online learning' },
      { domain: 'edx.org', label: 'edX', note: 'Online learning' },
      { domain: 'kaggle.com', label: 'Kaggle', note: 'Datasets & notebooks' },
      { domain: 'colab.research.google.com', label: 'Google Colab', note: 'Python notebooks' },
      { domain: 'huggingface.co', label: 'Hugging Face', note: 'ML models & datasets' },
      { domain: 'pytorch.org', label: 'PyTorch Docs', note: 'Deep learning' },
      { domain: 'tensorflow.org', label: 'TensorFlow Docs', note: 'Deep learning' },
    ],
  },
]

export const EXPLICITLY_BLOCKED_WEBSITES: BlockedWebsiteEntry[] = [
  { domain: 'youtube.com', label: 'YouTube', category: 'Video Streaming & Shorts' },
  { domain: 'm.youtube.com', label: 'YouTube Mobile', category: 'Video Streaming' },
  { domain: 'youtu.be', label: 'YouTube Shortlinks', category: 'Video Streaming' },
  { domain: 'music.youtube.com', label: 'YouTube Music', category: 'Audio Streaming' },
  { domain: 'instagram.com', label: 'Instagram', category: 'Social Media' },
  { domain: 'facebook.com', label: 'Facebook', category: 'Social Media' },
  { domain: 'threads.net', label: 'Threads', category: 'Social Media' },
  { domain: 'tiktok.com', label: 'TikTok', category: 'Short Video' },
  { domain: 'snapchat.com', label: 'Snapchat', category: 'Social Media' },
  { domain: 'netflix.com', label: 'Netflix', category: 'Entertainment' },
  { domain: 'primevideo.com', label: 'Prime Video', category: 'Entertainment' },
  { domain: 'disneyplus.com', label: 'Disney+', category: 'Entertainment' },
  { domain: 'reddit.com', label: 'Reddit', category: 'Discussion Forums' },
  { domain: 'pinterest.com', label: 'Pinterest', category: 'Image Sharing' },
  { domain: 'spotify.com', label: 'Spotify', category: 'Music Streaming' },
  { domain: 'discord.com', label: 'Discord', category: 'Gaming Chat' },
  { domain: 'steamcommunity.com', label: 'Steam Community', category: 'Gaming' },
  { domain: 'store.steampowered.com', label: 'Steam Store', category: 'Gaming' },
  { domain: 'flipkart.com', label: 'Flipkart', category: 'E-Commerce' },
  { domain: 'amazon.in', label: 'Amazon India', category: 'E-Commerce' },
  { domain: 'amazon.com', label: 'Amazon Global', category: 'E-Commerce' },
]

export const CENTRAL_APPROVED_DOMAINS: string[] = Array.from(
  new Set(APPROVED_WEBSITE_CATEGORIES.flatMap((c) => c.domains.map((d) => d.domain.toLowerCase())))
)

export const CENTRAL_BLOCKED_DOMAINS: string[] = Array.from(
  new Set(EXPLICITLY_BLOCKED_WEBSITES.map((w) => w.domain.toLowerCase()))
)

export const CENTRAL_RESTRICTED_APPLICATIONS: RestrictedAppEntry[] = [
  { id: 'app-discord', name: 'Discord', executable: 'Discord.exe', mode: 'enforce_block' },
  { id: 'app-steam', name: 'Steam Client', executable: 'steam.exe', mode: 'enforce_block' },
  { id: 'app-spotify', name: 'Spotify Music', executable: 'Spotify.exe', mode: 'enforce_block' },
  { id: 'app-vlc', name: 'VLC Media Player', executable: 'vlc.exe', mode: 'enforce_block' },
  { id: 'app-whatsapp', name: 'WhatsApp Desktop', executable: 'WhatsApp.exe', mode: 'enforce_block' },
  { id: 'app-telegram', name: 'Telegram Desktop', executable: 'Telegram.exe', mode: 'enforce_block' },
  { id: 'app-epic', name: 'Epic Games Launcher', executable: 'EpicGamesLauncher.exe', mode: 'enforce_block' },
  { id: 'app-notepad-test', name: 'Notepad (Test Target)', executable: 'notepad.exe', mode: 'enforce_block' },
]

export const CENTRAL_PROTECTED_PROCESSES: ProtectedProcessEntry[] = [
  { name: 'Visual Studio Code', executable: 'Code.exe', purpose: 'Development IDE' },
  { name: 'Google Antigravity', executable: 'Antigravity.exe', purpose: 'Agent & Dev Environment' },
  { name: 'Windows Explorer', executable: 'explorer.exe', purpose: 'OS Shell & File Manager' },
  { name: 'Node.js Runtime', executable: 'node.exe', purpose: 'Backend & Dev Tooling' },
  { name: 'Google Chrome', executable: 'chrome.exe', purpose: 'Primary Browser' },
  { name: 'Microsoft Edge', executable: 'msedge.exe', purpose: 'Secondary Browser' },
  { name: 'Windows Terminal', executable: 'wt.exe', purpose: 'Developer Terminal' },
  { name: 'PowerShell Core', executable: 'pwsh.exe', purpose: 'Shell CLI' },
  { name: 'Windows PowerShell', executable: 'powershell.exe', purpose: 'Shell CLI' },
  { name: 'Command Prompt', executable: 'cmd.exe', purpose: 'Console Shell' },
  { name: 'System Core (svchost)', executable: 'svchost.exe', purpose: 'Windows System Services' },
  { name: 'Desktop Window Manager', executable: 'dwm.exe', purpose: 'Display Compositor' },
  { name: 'Client/Server Runtime', executable: 'csrss.exe', purpose: 'Critical Windows Subsystem' },
  { name: 'Local Security Authority', executable: 'lsass.exe', purpose: 'Windows Authentication' },
  { name: 'Windows Logon', executable: 'winlogon.exe', purpose: 'User Session Manager' },
  { name: 'Windows Services Host', executable: 'services.exe', purpose: 'Service Control Manager' },
]

