import { Spin, Tooltip } from "antd";
import { useKeysBalance } from "@/services/billing";
import KeysAmount from "./KeysAmount";
export default function KeysBalance() {
  const balance = useKeysBalance();
  return (
    <Tooltip title={balance.error?.message || "Keys 余额"}>
      <span
        className="inline-flex items-center gap-2"
        style={{
          background: "var(--yp-neutral-100)",
          borderRadius: 8,
          padding: "6px 12px",
          minHeight: 38,
          cursor: "default",
        }}
        aria-label="Keys 余额"
      >
        {balance.isPending && <Spin size="small" />}
        <KeysAmount amount={balance.data?.balance} />
      </span>
    </Tooltip>
  );
}
