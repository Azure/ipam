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

// Signing in without an account to continue with, which asks the user to pick one with Microsoft Entra
// ID's account picker, so single sign-on can't continue with another account they're signed in with,
// such as an elevated one, without them choosing it.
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
