import Link from "next/link";
import { PasswordRecoveryForm } from "@/app/components/password-recovery";

export default async function ResetPasswordPage({ searchParams }: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  return <main className="auth-page">
    <Link href="/" className="back-link">← Back to NutriMetrics</Link>
    <PasswordRecoveryForm token={typeof token === "string" ? token : ""} />
  </main>;
}
