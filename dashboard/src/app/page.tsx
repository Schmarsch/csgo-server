import { redirect } from "next/navigation";
import { isLoggedIn } from "@/lib/auth";
import { GAME_MODES, MAPS } from "@/lib/server";
import Dashboard from "@/components/Dashboard";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (!(await isLoggedIn("page /"))) redirect("/login");

  const modes = Object.entries(GAME_MODES).map(([key, m]) => ({ key, label: m.label }));
  return <Dashboard maps={MAPS} modes={modes} />;
}
