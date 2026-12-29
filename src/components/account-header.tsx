import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/** Encabezado de las pantallas de cuenta: siempre con regreso a la aplicación (`/inicio` lleva al inicio de cada quien). */
export function AccountHeader({
  eyebrow,
  title,
  icon,
  description,
}: {
  eyebrow: string;
  title: string;
  icon?: ReactNode;
  description?: ReactNode;
}) {
  return (
    <header className="grid gap-1">
      <Link className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-md py-1 text-sm font-semibold text-primary hover:text-primary-hover" href="/inicio">
        <ArrowLeft aria-hidden className="size-4" />
        Volver a la aplicación
      </Link>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-faint-foreground">{eyebrow}</p>
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground [&>svg]:size-5 [&>svg]:text-primary">
        {icon}
        {title}
      </h1>
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
    </header>
  );
}
