import salonIconImg from '../../../img/Salon Icon.png';
import salonNameImg from '../../../img/Salon Name.png';
import { cn } from '@/lib/utils';

export interface LovelySalonLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const ICON_SIZE_CLASSES: Record<NonNullable<LovelySalonLogoProps['size']>, string> = {
  sm: 'h-9 w-9 rounded-lg',
  md: 'h-11 w-11 rounded-xl',
  lg: 'h-16 w-16 rounded-2xl',
  xl: 'h-24 w-24 rounded-3xl',
};

/**
 * Displays the client's custom `img/Salon Icon.png` emblem in a clean white-gold frame.
 * Scales the centered artwork inside the 2000x2000 transparent canvas so it stays sharp on all screens.
 */
export function LovelySalonLogo({ size = 'md', className }: LovelySalonLogoProps) {
  return (
    <div
      role="img"
      aria-label="Lovely Salon Logo"
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-[#E5C158]/80 bg-white shadow-md shadow-amber-900/10',
        ICON_SIZE_CLASSES[size],
        className,
      )}
    >
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white via-[#FFFDF7] to-[#FAF0CF]" />
      <img
        src={salonIconImg}
        alt=""
        aria-hidden="true"
        className="relative h-[155%] w-[155%] max-w-none shrink-0 object-contain select-none"
        draggable={false}
      />
    </div>
  );
}

export interface LovelySalonWordmarkProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const WORDMARK_SIZE_CLASSES: Record<NonNullable<LovelySalonWordmarkProps['size']>, string> = {
  xs: 'w-28',
  sm: 'w-36',
  md: 'w-44 sm:w-52',
  lg: 'w-56 sm:w-64',
};

/**
 * Displays the client's custom `img/Salon Name.png` metallic gold wordmark.
 * Crops excessive vertical transparent padding so the wide horizontal script renders crisp and legible.
 */
export function LovelySalonWordmark({ size = 'md', className }: LovelySalonWordmarkProps) {
  return (
    <span
      className={cn(
        'relative inline-flex aspect-[5.15/1] max-w-full items-center justify-center overflow-hidden',
        WORDMARK_SIZE_CLASSES[size],
        className,
      )}
    >
      <img
        src={salonNameImg}
        alt="Lovely Salon"
        className="h-auto w-[116%] max-w-none shrink-0 select-none object-contain"
        draggable={false}
      />
    </span>
  );
}
