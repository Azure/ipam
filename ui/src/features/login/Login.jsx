import { useState } from "react";

import { useMsalAuthentication } from "@azure/msal-react";
import { InteractionType } from "@azure/msal-browser";

import { loginRequest, selectAccountRequest } from "@/msal/authConfig";
import { readSignOut } from "@/msal/signOutRecord";

import SignInError from "./SignInError";

const Login = () => {
  // Signs the user in with a redirect, once. As Microsoft's own sites do, Microsoft Entra ID decides
  // whether to ask which account to use, unless the user has signed out of Azure IPAM since last picking
  // one, when another account may still be signed in. If Microsoft Entra ID sends back an error, the hook
  // returns it instead of redirecting again, so a sign-in that can't succeed doesn't loop.
  const [request] = useState(() => (readSignOut().settled ? loginRequest : selectAccountRequest));
  const { error } = useMsalAuthentication(InteractionType.Redirect, request);

  return error ? <SignInError error={error} /> : null;
};

export default Login;