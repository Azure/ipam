import { useMsalAuthentication } from "@azure/msal-react";
import { InteractionType } from "@azure/msal-browser";

import { loginRequest } from "@/msal/authConfig";

import SignInError from "./SignInError";

const Login = () => {
  // Signs the user in with a redirect, once. If Microsoft Entra ID sends back an error, the hook
  // returns it instead of redirecting again, so a sign-in that can't succeed doesn't loop.
  const { error } = useMsalAuthentication(InteractionType.Redirect, loginRequest);

  return error ? <SignInError error={error} /> : null;
};

export default Login;