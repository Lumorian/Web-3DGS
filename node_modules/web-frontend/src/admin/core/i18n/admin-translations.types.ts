// Admin 后台翻译类型约束（中英双语必须完全一致）

export interface AdminTranslations {
  admin: {
    app: {
      name: string;
      tagline: string;
    };
    common: {
      collapse: string;
      expand: string;
      menuLoadFailed: string;
      notification: string;
      profile: string;
      settings: string;
      logout: string;
      admin: string;
      light: string;
      dark: string;
      theme: string;
      language: string;
      search: string;
      confirm: string;
      cancel: string;
      save: string;
      submit: string;
      close: string;
      refresh: string;
      loading: string;
      empty: string;
      error: string;
      retry: string;
    };
    nav: {
      dashboard: string;
      models: string;
      engines: string;
      aiGeneration: string;
      gaussian: string;
      modelTools: string;
      mobile: string;
      system: string;
      templates: string;
      experimental: string;
      professional: string;
      media: string;
      account: string;
    };
  };
}
