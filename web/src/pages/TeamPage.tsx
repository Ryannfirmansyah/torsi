import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ROLES, type TeamMember } from "@torsi/shared";
import { api } from "../lib/api";
import { labels, plural } from "../lib/format";
import { useUser } from "../lib/session";
import { Button, CheckField, Dialog, Form, Loaded, PageHeader, SelectField, TextField, textOf, useChange, useTitle } from "../components/ui";

export function TeamPage() {
  useTitle("Team");
  const user = useUser();
  const [editing, setEditing] = useState<TeamMember | "new" | null>(null);
  const team = useQuery({ queryKey: ["team"], queryFn: () => api.get<TeamMember[]>("/team") });
  if (user.role !== "admin") return <PageHeader title="Team" note="Only administrators can manage accounts." />;
  return (
    <>
      <PageHeader title="Team">
        <Button onClick={() => setEditing("new")}>Add someone</Button>
      </PageHeader>
      <Loaded query={team}>
        {(members) => (
          <ul className="team">
            {members.map((member) => (
              <li key={member.id} className={member.active ? undefined : "off"}>
                <div>
                  <p className="plan-title">{member.name}</p>
                  <p className="muted">{member.email}</p>
                </div>
                <span>{labels.role[member.role]}</span>
                <span className="muted">{member.active ? plural(member.openWorkOrders, "open job") : "Switched off"}</span>
                <Button kind="text" onClick={() => setEditing(member)} aria-label={`Edit ${member.name}`}>
                  Edit
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      {editing && <MemberForm {...(editing !== "new" && { member: editing })} onClose={() => setEditing(null)} />}
    </>
  );
}

function MemberForm({ member, onClose }: { member?: TeamMember; onClose: () => void }) {
  const save = useChange(async (values: FormData) => {
    const body = { name: textOf(values, "name"), role: textOf(values, "role") };
    const password = textOf(values, "password");
    if (!member) return api.post("/team", { ...body, email: textOf(values, "email"), password });
    // The password goes first: if it is too short, nothing has changed yet.
    if (password) await api.put(`/team/${member.id}/password`, { password });
    return api.put(`/team/${member.id}`, { ...body, active: values.has("active") });
  }, onClose);
  const { fields } = save;
  return (
    <Dialog title={member ? `Edit ${member.name}` : "Add someone to the team"} onClose={onClose}>
      <Form
        onSubmit={save.run}
        error={save.error}
        fields={fields}
        busy={save.busy}
        submit={member ? "Save changes" : "Create account"}
        onCancel={onClose}
      >
        <TextField label="Name" name="name" defaultValue={member?.name} maxLength={80} error={fields.name} />
        {!member && <TextField label="Email" name="email" type="email" autoComplete="off" error={fields.email} />}
        <SelectField
          label="Role"
          name="role"
          defaultValue={member?.role ?? "technician"}
          hint="Technicians do the jobs. Planners also plan, assign and close them. Administrators also manage accounts."
        >
          {ROLES.map((role) => (
            <option key={role} value={role}>
              {labels.role[role]}
            </option>
          ))}
        </SelectField>
        <TextField
          label={member ? "New password (only if they forgot it)" : "First password"}
          name="password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters. Tell it to them in person. They can change it themselves."
          error={fields.password}
        />
        {member && (
          <CheckField
            label="Can sign in"
            name="active"
            defaultChecked={member.active}
            hint={
              member.openWorkOrders === 0
                ? "Switching it off ends their sessions right away. Their past work stays in the records."
                : "Switching it off ends their sessions right away. Jobs they have not started are free for others again. Started jobs keep their name until you reassign them."
            }
          />
        )}
      </Form>
    </Dialog>
  );
}
