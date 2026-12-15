import type { Metadata } from "next";
import { QuickScan } from "@/components/outreach/quick-scan";

export const metadata: Metadata = { title: "Scan and send · HeatmapSEO" };

export default function QuickScanPage() {
  return <QuickScan />;
}
