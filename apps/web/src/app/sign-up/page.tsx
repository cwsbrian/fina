import React, { Suspense } from "react";
import { AuthForm } from "../../components/AuthForm";
import { redirect } from "next/navigation";
import { signUpQueryIsMcpAuthorization } from "../../auth/mcp-login";

export default function SignUpPage({
  searchParams = {},
}: {
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  if (signUpQueryIsMcpAuthorization(searchParams)) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(searchParams)) {
      if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
      else if (value !== undefined) params.set(key, value);
    }
    redirect(`/sign-in?${params.toString()}`);
  }
  return (
    <Suspense fallback={null}>
      <AuthForm mode="signUp" />
    </Suspense>
  );
}
