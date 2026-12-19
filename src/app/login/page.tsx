import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getRequestAuthContext } from "@/lib/auth";
import { LoginForm } from "@/components/login/login-form";

export const metadata: Metadata = {
  title: "Admin Access — SlashStudio",
  description: "Sign in with your SlashStudio admin passphrase.",
};

export default async function LoginPage() {
  const auth = await getRequestAuthContext();
  if (auth.isAdmin) {
    redirect("/");
  }

  return (
    <main className="relative flex min-h-dvh w-full items-center justify-center overflow-hidden bg-background p-6">
      <div
        className="dot-grid-canvas pointer-events-none absolute inset-0"
        aria-hidden="true"
      />
      <LoginForm />
    </main>
  );
}
