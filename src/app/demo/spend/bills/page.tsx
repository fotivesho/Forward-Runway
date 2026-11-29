import { redirect } from "next/navigation";

/** Bills now live in Budget (money in, bills, everyday budget). Old links land there. */
export default function Page() {
  redirect("/demo/spend#bills");
}
