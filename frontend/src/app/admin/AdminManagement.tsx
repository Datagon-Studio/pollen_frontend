import { AppLayout } from "@/components/layout/AppLayout";
import { PageHeader } from "@/components/ui/page-header";
import { AccountPeople } from "@/components/settings/AccountPeople";

export default function AdminManagement() {
  return (
    <AppLayout>
      <PageHeader
        title="Admins"
        description="Add someone, or change a role and the pages they can see"
      />
      <div className="max-w-6xl">
        <AccountPeople />
      </div>
    </AppLayout>
  );
}
