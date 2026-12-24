import { redirect } from "next/navigation";
import { Home } from "@/components/Home";
import { getToken } from "@/lib/session";

export default async function Page() {
  if (!(await getToken())) redirect("/login");
  return <Home />;
}
