import { Construction } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'

export function PhasePlaceholder({
  title,
  description,
  phase,
  planned
}: {
  title: string
  description: string
  phase: string
  planned: string[]
}) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="page-title">{title}</h2>
        <p className="page-subtitle">{description}</p>
      </div>
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 flex-wrap">
            <CardTitle>Module planned</CardTitle>
            <Badge tone="warning">{phase}</Badge>
          </div>
          <CardDescription>
            This section is part of the full SuperReel roadmap. It is visible in the navigation now, but its full workflow will be implemented in the scheduled phase.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-start gap-3 rounded-lg border bg-background/30 p-4">
            <div className="h-10 w-10 rounded-lg bg-amber-500/10 text-amber-400 flex items-center justify-center border border-amber-500/20">
              <Construction className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">Planned capabilities</p>
              <ul className="mt-2 list-disc pl-5 text-sm text-muted-foreground space-y-1">
                {planned.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
