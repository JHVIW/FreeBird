"use server";
import { fstr, fbool, run } from "@/lib/action";
import { closeMonth } from "@/lib/month";

export async function lockMonth(fd: FormData) {
  const month = fstr(fd, "month");
  await run("close", "/maand?month=" + encodeURIComponent(month), async () => {
    if (!fbool(fd, "confirmed")) throw new Error("Bevestig de maandafsluiting.");
    await closeMonth(month);
  }, "Maand intern afgesloten");
}
