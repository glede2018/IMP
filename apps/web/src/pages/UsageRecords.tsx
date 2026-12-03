import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, DatePicker, Form, Input, Space, Table } from "antd";
import type { Dayjs } from "dayjs";
import { getPage, formatDate } from "@/services/api";
import type { UsageRecord } from "@/services/billing";
import KeysAmount from "@/components/KeysAmount";
export default function UsageRecords() {
  const [form] = Form.useForm<{ q?: string; time?: [Dayjs, Dayjs] }>();
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10 });
  const [filters, setFilters] = useState<{
    q?: string;
    start?: string;
    end?: string;
  }>({});
  const query = useQuery({
    queryKey: ["keys-usage-records", pagination, filters],
    queryFn: () =>
      getPage<UsageRecord>("/billing/ledger", { ...pagination, ...filters }),
  });
  return (
    <div className="space-y-4">
      <div className="yp-card p-4">
        <Form
          form={form}
          name="usage-filter"
          onFinish={(values) => {
            setFilters({
              q: values.q?.trim(),
              start: values.time?.[0].toISOString(),
              end: values.time?.[1].toISOString(),
            });
            setPagination((previous) => ({ ...previous, page: 1 }));
          }}
        >
          <Space wrap>
            <Form.Item name="q" noStyle>
              <Input
                className="yp-search-field"
                style={{ width: 240 }}
                placeholder="搜索消费用户、消费内容"
                aria-label="搜索消费用户、消费内容"
                allowClear
                maxLength={120}
                onPressEnter={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  form.submit();
                }}
              />
            </Form.Item>
            <Form.Item name="time" noStyle>
              <DatePicker.RangePicker
                showTime
                format="YYYY-MM-DD HH:mm:ss"
                placeholder={["开始时间", "结束时间"]}
              />
            </Form.Item>
            <Button type="primary" htmlType="submit">
              查询
            </Button>
            <Button
              onClick={() => {
                form.resetFields();
                setFilters({});
                setPagination((previous) => ({ ...previous, page: 1 }));
              }}
            >
              重置
            </Button>
          </Space>
        </Form>
      </div>
      {query.error && (
        <Alert
          type="error"
          message={query.error.message}
          action={<Button onClick={() => void query.refetch()}>重试</Button>}
        />
      )}
      <div className="yp-card overflow-hidden">
        <Table
          rowKey="id"
          loading={query.isPending}
          dataSource={query.data?.items || []}
          pagination={{
            current: pagination.page,
            pageSize: pagination.pageSize,
            total: query.data?.total || 0,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (total) => `共 ${total} 条`,
            onChange: (page, pageSize) => setPagination({ page, pageSize }),
          }}
          columns={[
            {
              title: "消费用户",
              width: "22%",
              render: (_, r) => (
                <div>
                  {r.user.name}
                  <div
                    className="text-xs"
                    style={{ color: "var(--yp-neutral-500)" }}
                  >
                    {r.user.username}
                  </div>
                </div>
              ),
            },
            { title: "消费内容", dataIndex: "description" },
            {
              title: "消费 Keys",
              align: "right",
              width: 160,
              render: (_, r) => <KeysAmount amount={Math.abs(r.amount)} />,
            },
            {
              title: "消费时间",
              width: 200,
              render: (_, r) => formatDate(r.createdAt),
            },
          ]}
        />
      </div>
    </div>
  );
}
