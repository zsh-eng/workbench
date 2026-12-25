import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";

export default function BouncyButton({
  children,
  variant = "default",
  className,
  pressed,
  asButton = false,
  disabled = false,
  onClick,
}: {
  children: React.ReactNode;
  variant?: "default" | "medium" | "large";
  className?: string;
  pressed?: boolean;
  asButton?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const [pointerDown, setPointerDown] = useState(false);
  const isPressed = pressed ?? pointerDown;
  const [wasPressed, setWasPressed] = useState(isPressed);
  const [isReleased, setIsReleased] = useState(false);
  if (wasPressed !== isPressed) {
    setWasPressed(isPressed);
    setIsReleased(!isPressed);
  }

  useEffect(() => {
    if (!isReleased) return;
    const timer = setTimeout(() => setIsReleased(false), 150);
    return () => clearTimeout(timer);
  }, [isReleased]);

  const handlePress = () => setPointerDown(true);
  const handleRelease = () => setPointerDown(false);
  useEffect(() => {
    if (!pointerDown) return;
    document.addEventListener("mouseup", handleRelease);
    return () => document.removeEventListener("mouseup", handleRelease);
  }, [pointerDown]);

  const Comp = asButton ? "button" : "div";

  return (
    <Comp
      className={cn(
        "h-max w-max cursor-pointer transition-transform duration-150 active:duration-100",
        !disabled && isPressed && "scale-90",
        !disabled && isReleased && "scale-105",
        variant == "medium" && !disabled && isPressed && "scale-95",
        variant == "medium" && !disabled && "duration-200 active:duration-150",
        variant == "medium" && !disabled && isReleased && "scale-102",
        variant == "large" && !disabled && isPressed && "scale-98",
        variant == "large" && !disabled && "duration-300 active:duration-200",
        variant == "large" && !disabled && isReleased && "scale-101",
        disabled && "cursor-not-allowed",
        className,
      )}
      onMouseDown={handlePress}
      onMouseUp={handleRelease}
      onMouseLeave={handleRelease}
      onDragEnd={handleRelease}
      onTouchStart={handlePress}
      onTouchEnd={handleRelease}
      onClick={onClick}
    >
      {children}
    </Comp>
  );
}
