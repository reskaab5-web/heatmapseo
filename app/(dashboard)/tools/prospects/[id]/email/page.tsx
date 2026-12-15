import type { Metadata } from "next";
import { OutreachReview } from "@/components/outreach/review";

export const metadata: Metadata = { title: "Email this map · HeatmapSEO" };

export default async function ProspectEmailPage(props: PageProps<"/tools/prospects/[id]/email">) {
  const { id } = await props.params;
  return <OutreachReview id={id} />;
}
