import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  App,
  Button,
  Descriptions,
  Empty,
  Modal,
  Radio,
  Spin,
} from "antd";
import { request, save } from "@/services/api";
import {
  createPayment,
  useKeysBalance,
  type RechargePackage,
  type PaymentOrder,
} from "@/services/billing";
import KeysAmount from "@/components/KeysAmount";
import "./recharge.css";
export default function Recharge() {
  const { message } = App.useApp();
  const client = useQueryClient();
  const balance = useKeysBalance();
  const packages = useQuery({
    queryKey: ["creatkey-recharge-packages"],
    queryFn: () => request<RechargePackage[]>("/billing/packages"),
  });
  const [order, setOrder] = useState<PaymentOrder>();
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const selected =
    packages.data?.find((item) => item.id === selectedId) || packages.data?.[0];
  const pending = useRef<{ packageId: string; requestId: string }>();
  const notified = useRef<string>();
  const payment = useQuery({
    queryKey: ["creatkey-payment", order?.id],
    queryFn: () => request<PaymentOrder>(`/billing/orders/${order!.id}`),
    enabled: !!order,
    initialData: order,
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.status === "PENDING" &&
      new Date(q.state.data.expiresAt).getTime() > Date.now()
        ? 3000
        : false,
  });
  const current = payment.data || order;
  useEffect(() => {
    if (current?.status === "PAID" && notified.current !== current.id) {
      notified.current = current.id;
      pending.current = undefined;
      message.success("充值成功");
      void client.invalidateQueries({ queryKey: ["creatkey-balance"] });
    }
  }, [current, client, message]);
  async function buy(item: RechargePackage) {
    setBusy(true);
    if (pending.current?.packageId !== item.id)
      pending.current = { packageId: item.id, requestId: crypto.randomUUID() };
    try {
      const result = await createPayment(item.id, pending.current.requestId);
      setOrder(result);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function close() {
    if (!current) return;
    if (current.status === "PENDING") {
      setBusy(true);
      try {
        const result = await save<PaymentOrder>(
          `/billing/orders/${current.id}/cancel`,
          {},
        );
        if (result.status === "PAID")
          void client.invalidateQueries({ queryKey: ["creatkey-balance"] });
      } catch (e) {
        message.error((e as Error).message);
        return;
      } finally {
        setBusy(false);
      }
    }
    setOrder(undefined);
    pending.current = undefined;
  }
  return (
    <div className="space-y-4 yp-recharge">
      <div className="yp-card yp-recharge-balance">
        <span className="yp-recharge-label">当前余额</span>
        <div className="font-semibold">
          <KeysAmount amount={balance.data?.balance} fontSize={28} />
        </div>
      </div>
      {(packages.error || balance.error) && (
        <Alert
          type="error"
          message={(packages.error || balance.error)?.message}
          action={
            <Button
              onClick={() => {
                void packages.refetch();
                void balance.refetch();
              }}
            >
              重试
            </Button>
          }
        />
      )}
      <div className="yp-card p-4">
        {packages.isPending ? (
          <div className="p-12 text-center">
            <Spin />
          </div>
        ) : !packages.data?.length ? (
          <Empty description="暂无充值套餐" />
        ) : (
          <Radio.Group
            className="yp-recharge-packages"
            value={selected?.id}
            onChange={(event) => setSelectedId(event.target.value)}
            disabled={busy || !!order}
            aria-label="充值套餐"
          >
            {packages.data.map((item) => (
              <Radio.Button
                key={item.id}
                value={item.id}
                className="yp-recharge-package"
              >
                <span className="yp-recharge-package-name">{item.name}</span>
                <span className="yp-recharge-package-keys">
                  <KeysAmount amount={item.keys} fontSize={20} />
                </span>
                <span className="yp-recharge-price">
                  <span>¥</span>
                  {(item.amountFen / 100).toLocaleString("zh-CN", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </Radio.Button>
            ))}
          </Radio.Group>
        )}
        {selected && (
          <div className="yp-recharge-checkout">
            <div className="yp-recharge-selection">
              <span className="yp-recharge-label">{selected.name}</span>
              <KeysAmount amount={selected.keys} />
            </div>
            <div className="yp-recharge-pay">
              <span>¥{(selected.amountFen / 100).toFixed(2)}</span>
              <Button
                type="primary"
                loading={busy}
                disabled={!!order}
                onClick={() => void buy(selected)}
              >
                立即充值
              </Button>
            </div>
          </div>
        )}
      </div>
      <Modal
        title="微信扫码充值"
        width={440}
        open={!!order}
        onCancel={() => void close()}
        footer={
          <Button loading={busy} onClick={() => void close()}>
            {current?.status === "PENDING" ? "取消支付" : "关闭"}
          </Button>
        }
        maskClosable={false}
        destroyOnClose
      >
        {current && (
          <div className="text-center">
            <Descriptions
              className="mb-4"
              size="small"
              column={1}
              items={[
                {
                  key: "keys",
                  label: "充值数量",
                  children: <KeysAmount amount={current.keys} />,
                },
                {
                  key: "amount",
                  label: "支付金额",
                  children: (
                    <strong>¥{(current.amountFen / 100).toFixed(2)}</strong>
                  ),
                },
              ]}
            />
            {current.status === "PAID" ? (
              <Alert type="success" message="充值成功" />
            ) : current.status === "CLOSED" ? (
              <Alert type="info" message="订单已关闭" />
            ) : new Date(current.expiresAt).getTime() <= Date.now() ? (
              <Alert type="info" message="订单已过期，请重新充值" />
            ) : current.mock ? (
              <Alert type="info" message="当前为模拟支付，暂不支持实际充值" />
            ) : current.qrImage ? (
              <img
                src={current.qrImage}
                className="yp-recharge-qrcode"
                alt="微信支付二维码"
                style={{ width: 256, maxWidth: "100%", margin: "auto" }}
              />
            ) : (
              <Spin />
            )}
            {payment.error && (
              <Alert
                className="mt-4"
                type="error"
                message={payment.error.message}
                action={
                  <Button onClick={() => void payment.refetch()}>重试</Button>
                }
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
