import * as React from "react";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";

import type { Press } from "./press";
import { cn } from "@/lib/utils";

type RenderProp = Parameters<typeof useRender>[0]["render"];

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium outline-none transition-[background-color,color,border-color,box-shadow,opacity,transform,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline:
          "border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg:first-child]:pl-3 has-[>svg:last-child]:pr-3",
        sm: "h-8 gap-1.5 px-3 has-[>svg:first-child]:pl-2.5 has-[>svg:last-child]:pr-2.5",
        lg: "h-10 px-6 has-[>svg:first-child]:pl-4 has-[>svg:last-child]:pr-4",
        icon: "size-9",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant,
  size,
  render,
  press,
  faceClassName,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    render?: RenderProp;
    press?: Press;
    /** Opt in to a filled, moving face. Keep layout and focus on the button. */
    faceClassName?: string;
  }) {
  const children = faceClassName ? (
    <span
      data-press-face=""
      className={cn(buttonVariants({ variant, size, className: faceClassName }))}
    >
      {props.children}
    </span>
  ) : (
    props.children
  );
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps(
      {
        "data-slot": "button",
        type: "button",
        "data-press": press ?? (size?.startsWith("icon") ? "compact" : "fade"),
        className: faceClassName
          ? cn(
              "inline-flex items-center justify-center outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
              className,
            )
          : cn(buttonVariants({ variant, size, className })),
      },
      { ...props, children },
    ),
  });
}

export { Button, buttonVariants };
