import { redirect } from "next/navigation";

// The flow page was retired: Bills shows the same split. Old links land there.
export default function Page() {
  redirect("/demo/spend/bills");
}
