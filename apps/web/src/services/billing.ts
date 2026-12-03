import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { request, save } from "./api";
export type KeysBalance = { balance: number; frozen: number };
export type RechargePackage = {
  id: string;
  name: string;
  keys: number;
  amountFen: number;
};
export type PaymentOrder = {
  id: string;
  orderNo: string;
  keys: number;
  amountFen: number;
  status: "PENDING" | "PAID" | "CLOSED";
  expiresAt: string;
  qrImage: string;
  mock: boolean;
};
export type UsageRecord = {
  id: string;
  amount: number;
  description: string;
  reference: string;
  createdAt: string;
  user: { id: string; name: string; username: string };
};
export function useKeysBalance() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["creatkey-balance", user?.id],
    queryFn: () => request<KeysBalance>("/billing/balance"),
    enabled: !!user,
    staleTime: 10000,
    refetchInterval: 30000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    retry: false,
  });
}
export const createPayment = (packageId: string, requestId: string) =>
  save<PaymentOrder>("/billing/orders", { packageId, requestId });
