import Link from "next/link";
import { notFound } from "next/navigation";

import { PricesPanel } from "@/components/dashboard/prices-panel";
import { ProjectTabs } from "@/components/dashboard/project-tabs";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getProject as dbGetProject } from "@/lib/db";
import { parseProject } from "@/lib/db/parse";
import { loadMatrixState } from "@/lib/pricing";
import { getPricingSettings, listPriceHistory } from "@/lib/pricing/db";
import { isStoreConnected } from "@/lib/publish";
import { storeIconUrl } from "@/lib/store-icons";

export const maxDuration = 300;

export default async function ProjectPricesPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const project = parseProject(dbGetProject(projectId) ?? {});
  if (!project.id) notFound();

  const header = (
    <>
      <div>
        <Link href="/" className="text-sm text-muted-foreground hover:text-foreground">
          ← My projects
        </Link>
      </div>
      <div className="flex items-center gap-4">
        {project.icon_url ? (
          <img src={storeIconUrl(project.icon_url)} alt="" className="h-16 w-16 rounded-2xl border" />
        ) : null}
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">{project.app_name ?? project.name}</h1>
          <p className="text-sm text-muted-foreground">
            Google Play prices · Package name: {project.store_identifier}
          </p>
        </div>
      </div>
      <ProjectTabs projectId={project.id} store={project.store} active="prices" />
    </>
  );

  if (project.store !== "playstore") {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <p className="text-sm text-muted-foreground">Prices are managed for Google Play projects only.</p>
      </div>
    );
  }

  const connected = await isStoreConnected({ userId: project.user_id, projectId: project.id }, "playstore");
  if (!connected) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Card>
          <CardHeader>
            <CardTitle>Connect Google Play first</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <p className="max-w-prose text-sm text-muted-foreground">
              Prices are read from and sent to Google Play with the service account key saved for this
              project. This project has no Google Play key yet.
            </p>
            <Link href={`/projects/${project.id}#store`} className={buttonClasses({ variant: "outline" })}>
              Connect Google Play
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const settings = getPricingSettings(project.id);
  const matrix = await loadMatrixState(settings.matrixPath);
  const history = listPriceHistory(project.id);

  return (
    <div className="flex flex-col gap-6">
      {header}
      <PricesPanel
        projectId={project.id}
        initialMatrix={matrix}
        initialMapping={settings.mapping}
        history={history}
      />
    </div>
  );
}
