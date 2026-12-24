import { redirect } from "next/navigation";
import { ProfilePage } from "@/components/ProfilePage";
import { apiUrl, getToken } from "@/lib/session";

export default async function Page() {
  if (!(await getToken())) redirect("/login");
  return <ProfilePage mcpUrl={new URL("/mcp", apiUrl()).href} />;
}
