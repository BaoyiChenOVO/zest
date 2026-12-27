/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEFAULT_BASE_URL?: string;
  readonly VITE_DEFAULT_HUB_URL?: string;
  readonly VITE_DEFAULT_TOKEN?: string;
  readonly VITE_DEFAULT_AMAP_API_KEY?: string;
  readonly VITE_DEFAULT_AMAP_DEFAULT_CITY?: string;
  readonly VITE_DEFAULT_QWEATHER_API_KEY?: string;
  readonly VITE_DEFAULT_QWEATHER_API_HOST?: string;
  readonly VITE_DEFAULT_QWEATHER_DEFAULT_CITY?: string;
  readonly VITE_DEFAULT_EXPRESS_KEY?: string;
  readonly VITE_DEFAULT_EXPRESS_CUSTOMER?: string;
  readonly VITE_DEFAULT_EXPRESS_PHONE_TAIL?: string;
  readonly VITE_DEFAULT_FEISHU_APP_ID?: string;
  readonly VITE_DEFAULT_FEISHU_APP_SECRET?: string;
  readonly VITE_DEFAULT_FEISHU_WEBHOOK_URL?: string;
  readonly VITE_DEFAULT_GITHUB_TOKEN?: string;
  readonly VITE_DEFAULT_GITHUB_REPOS?: string;
  readonly VITE_DEFAULT_RSS_URLS?: string;
  readonly VITE_DEFAULT_STEAM_API_KEY?: string;
  readonly VITE_DEFAULT_STEAM_ID?: string;
  readonly VITE_DEFAULT_STEAM_WATCH_APP_IDS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
