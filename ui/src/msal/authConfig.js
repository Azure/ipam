// import { LogLevel } from '@azure/msal-browser';

import {
  ENGINE_APP_ID,
  UI_APP_ID,
  TENANT_ID
} from "@/config/env";

import {
  AZURE_AD,
  MS_GRAPH
} from "@/config/azureClouds";

export const msalConfig = {
  auth: {
    clientId: UI_APP_ID,
    authority: `https://${AZURE_AD}/${TENANT_ID}`,
    redirectUri: window.location.origin,
  },
  cache: {
    cacheLocation: "localStorage", // This configures where your cache will be stored
  },
  system: {
    allowRedirectInIframe: false,
    // MSAL 5.32.0 and later get tokens from the Windows or Mac account broker by default. Keep to the web
    // flow until tokenService.js handles the broker's errors, some of which would otherwise leave requests
    // failing without asking the user to sign in again.
    allowPlatformBroker: false,
    // Renew tokens within 10 minutes of expiry (MSAL's default is 5), so a token copied from the UI
    // for use with the API always has time left on it.
    tokenRenewalOffsetSeconds: 600,
    /**
     * Below you can configure MSAL.js logs. For more information, visit:
     * https://docs.microsoft.com/azure/active-directory/develop/msal-logging-js
     */
    // loggerOptions: {
    //     loggerCallback(logLevel, message) {
    //         console.log(message);
    //     },
    //     logLevel: LogLevel.Trace,
    //     piiLoggingEnabled: true // Set to true to enable PII logging. This is not recommended in production.
    // }
  }
};

export const loginRequest = {
  scopes: [`api://${ENGINE_APP_ID}/access_as_user`],
  extraScopesToConsent: ["openid", "profile", "offline_access", "User.Read", "Directory.Read.All"]
};

// Asks the user to pick the account on Microsoft Entra ID's account picker, where single sign-on could
// otherwise continue with an account they didn't choose, such as an elevated one still signed in after they
// signed out of another. Without a prompt, Microsoft Entra ID signs in the only account signed in, and shows
// the picker itself when there are several.
export const selectAccountRequest = {
  ...loginRequest,
  prompt: "select_account",
};

export const apiRequest = {
  scopes: [`api://${ENGINE_APP_ID}/access_as_user`],
};

export const graphConfig = {
  graphMeEndpoint: `https://${MS_GRAPH}/v1.0/me`,
  graphUsersEndpoint: `https://${MS_GRAPH}/v1.0/users`,
  graphPrincipalsEndpoint: `https://${MS_GRAPH}/v1.0/servicePrincipals`,
  graphMePhotoEndpoint: `https://${MS_GRAPH}/v1.0/me/photo/$value`
};
