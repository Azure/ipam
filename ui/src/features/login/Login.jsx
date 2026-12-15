import { useMsalAuthentication } from "@azure/msal-react";
import { InteractionType } from "@azure/msal-browser";

import { selectAccountRequest } from "@/msal/authConfig";

import SignInError from "./SignInError";

const Login = () => {
  // Signs the user in with a redirect, once, asking them to pick the account. If Microsoft Entra ID sends
  // back an error, the hook returns it instead of redirecting again, so a sign-in that can't succeed
  // doesn't loop.
  const { error } = useMsalAuthentication(InteractionType.Redirect, selectAccountRequest);

  return error ? <SignInError error={error} /> : null;
};

export default Login;