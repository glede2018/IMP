import Icon from "@ant-design/icons";
const Coins = () => (
  <svg
    viewBox="0 0 24 24"
    width="1em"
    height="1em"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <ellipse cx="9" cy="6" rx="7" ry="3" />
    <path d="M2 6v4c0 1.7 3.1 3 7 3M2 10v4c0 1.7 3.1 3 7 3M2 14v4c0 1.7 3.1 3 7 3" />
    <ellipse cx="16" cy="13" rx="6" ry="3" />
    <path d="M10 13v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5" />
  </svg>
);
export default function KeysAmount({
  amount,
  fontSize = 13,
  color = "var(--yp-primary, #ea580c)",
}: {
  amount: number | null | undefined;
  fontSize?: number;
  color?: string;
}) {
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap"
      style={{ color, fontSize }}
    >
      <Icon component={Coins} />
      <span>{amount == null ? "—" : amount.toLocaleString("zh-CN")} Keys</span>
    </span>
  );
}
