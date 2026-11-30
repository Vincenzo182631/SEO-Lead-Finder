import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { AuthForm } from "../auth-form";

export const metadata = { title: "Create workspace" };
export default async function SignupPage() {
  if (await getSession()) redirect("/");
  return <AuthForm mode="signup" />;
}
