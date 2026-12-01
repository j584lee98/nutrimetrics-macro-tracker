import Link from "next/link";
import { PasswordRecoveryRequest } from "@/app/components/password-recovery";

export default function ForgotPasswordPage() {
  return <main className="auth-page">
    <Link href="/" className="back-link">← Back to NutriMetrics</Link>
    <PasswordRecoveryRequest />
  </main>;
}
