import LiveAnalytics from "@/components/analytics/LiveAnalytics";
import "./analytics.css";

export default function Home({
  page = "content",
}: {
  page?: "content" | "business";
}) {
  return <LiveAnalytics key={page} page={page} />;
}
