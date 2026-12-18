import type { ReactNode } from "react";
import { resolveApplicationUrl } from "./access";

/**
 * Start hosted login in the current tab. The browser serializes the origin and
 * local path on submit so link rewriting cannot remove the required origin.
 *
 * @param props.returnTo Local pathname without query or fragment.
 * @param props.children Submit button for this entry point.
 * @returns A GET form targeting the configured sign-in endpoint.
 */
export function SignInForm({
  returnTo,
  children,
}: {
  returnTo: string;
  children: ReactNode;
}) {
  const action = resolveApplicationUrl(
    import.meta.env.VITE_DIGITAL_TWIN_SIGN_IN_URL,
    "api/digital-twin/sign-in",
    import.meta.env.BASE_URL,
    document.baseURI
  );
  return (
    <form method="get" action={action}>
      <input type="hidden" name="frontendOrigin" value={window.location.origin} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {children}
    </form>
  );
}
