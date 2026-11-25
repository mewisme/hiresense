'use client';

import { createContext, useContext, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { GlobeIcon } from 'lucide-react';
import * as BasePhoneInput from 'react-phone-number-input';
import flags from 'react-phone-number-input/flags';
import en from 'react-phone-number-input/locale/en';
import vi from 'react-phone-number-input/locale/vi';
import { cn } from 'cn';
import { Button } from '@hiresense/ui/components/button';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxSeparator,
  ComboboxTrigger,
  ComboboxValue,
} from '@hiresense/ui/components/combobox';
import { Input } from '@hiresense/ui/components/input';
import { ScrollArea } from '@hiresense/ui/components/scroll-area';

type PhoneInputSize = 'sm' | 'default' | 'lg';

const PhoneInputContext = createContext<{
  variant: PhoneInputSize;
  popupClassName?: string;
}>({ variant: 'default' });

type PhoneInputProps = Omit<React.ComponentProps<'input'>, 'onChange' | 'value' | 'ref'> &
  Omit<BasePhoneInput.Props<typeof BasePhoneInput.default>, 'onChange'> & {
    onChange?: (value: string) => void;
    variant?: PhoneInputSize;
    popupClassName?: string;
  };

function PhoneInput({
  className,
  variant = 'default',
  popupClassName,
  onChange,
  value,
  defaultCountry = 'VN',
  labels,
  placeholder,
  autoComplete = 'tel',
  ...props
}: PhoneInputProps) {
  const locale = useLocale();
  const t = useTranslations('common.phoneInput');
  // Existing profiles and extracted CV contacts can contain national-format numbers.
  // Normalize only the displayed value; leave the saved draft untouched until an edit.
  const normalizedValue = useMemo(
    () =>
      value ? (BasePhoneInput.parsePhoneNumber(value, defaultCountry)?.number ?? value) : undefined,
    [value, defaultCountry],
  );

  return (
    <PhoneInputContext.Provider value={{ variant, popupClassName }}>
      <BasePhoneInput.default
        className={cn(
          'flex min-w-0 items-stretch',
          props['aria-invalid'] &&
            '[&_*[data-slot=combobox-trigger]]:border-destructive [&_*[data-slot=combobox-trigger]]:ring-destructive/50',
          className,
        )}
        flagComponent={FlagComponent}
        countrySelectComponent={CountrySelect}
        inputComponent={InputComponent}
        smartCaret={false}
        defaultCountry={defaultCountry}
        labels={labels ?? (locale === 'vi' ? vi : en)}
        placeholder={placeholder ?? t('placeholder')}
        autoComplete={autoComplete}
        value={normalizedValue}
        onChange={(nextValue) => onChange?.(nextValue ?? '')}
        {...props}
      />
    </PhoneInputContext.Provider>
  );
}

function InputComponent({ className, ...props }: React.ComponentProps<typeof Input>) {
  const { variant } = useContext(PhoneInputContext);

  return (
    <Input
      className={cn(
        'min-w-0 flex-1 ring-none! rounded-s-none outline-none! focus:z-1',
        variant === 'sm' && 'h-7',
        variant === 'lg' && 'h-9',
        className,
      )}
      {...props}
    />
  );
}

type CountryEntry = { label: string; value: BasePhoneInput.Country | undefined };

type CountrySelectProps = {
  disabled?: boolean;
  readOnly?: boolean;
  value: BasePhoneInput.Country;
  options: CountryEntry[];
  onChange: (country: BasePhoneInput.Country) => void;
  'aria-label'?: string;
};

function CountrySelect({
  disabled,
  readOnly,
  value: selectedCountry,
  options: countryList,
  onChange,
  'aria-label': ariaLabel,
}: CountrySelectProps) {
  const { variant, popupClassName } = useContext(PhoneInputContext);
  const t = useTranslations('common.phoneInput');
  const [searchValue, setSearchValue] = useState('');
  const filteredCountries = useMemo(() => {
    const query = searchValue.trim().toLocaleLowerCase();
    return countryList.filter(
      ({ value, label }) =>
        value &&
        (label.toLocaleLowerCase().includes(query) ||
          value.toLowerCase().includes(query) ||
          `+${BasePhoneInput.getCountryCallingCode(value)}`.includes(query)),
    );
  }, [countryList, searchValue]);

  return (
    <Combobox
      items={filteredCountries}
      filter={null}
      disabled={disabled}
      readOnly={readOnly}
      value={selectedCountry || ''}
      onValueChange={(country: BasePhoneInput.Country | null) => {
        if (country) onChange(country);
      }}
    >
      <ComboboxTrigger
        aria-label={ariaLabel}
        render={
          <Button
            type="button"
            variant="outline"
            size={variant}
            className={cn(
              'h-auto self-stretch rounded-e-none flex gap-1 border-e-0 px-2.5 py-0 leading-none hover:bg-transparent focus:z-10 data-pressed:bg-transparent',
              disabled && 'opacity-50',
            )}
            disabled={disabled}
          >
            <span className="sr-only">
              <ComboboxValue />
            </span>
            <FlagComponent country={selectedCountry} countryName={selectedCountry} />
          </Button>
        }
      />
      <ComboboxContent
        className={cn('w-xs *:data-[slot=input-group]:bg-transparent', popupClassName)}
      >
        <ComboboxInput
          aria-label={t('searchCountry')}
          placeholder={t('searchCountry')}
          value={searchValue}
          onChange={(event) => setSearchValue(event.target.value)}
          showTrigger={false}
          className="border-input focus-visible:border-border rounded-none border-0 px-0 py-2.5 shadow-none ring-0! outline-none! focus-visible:ring-0 focus-visible:ring-offset-0"
        />
        <ComboboxSeparator />
        <ComboboxEmpty className="px-4 py-2.5 text-sm">{t('noCountry')}</ComboboxEmpty>
        <ComboboxList className="p-0">
          {filteredCountries.length > 0 && (
            <div className="relative flex max-h-[inherit]">
              <div className="p-1 flex max-h-[inherit] w-full scroll-pt-2 scroll-pb-2 flex-col overscroll-contain">
                <ScrollArea className="size-full min-h-0 **:data-[slot=scroll-area-scrollbar]:m-0 [&_[data-slot=scroll-area-viewport]]:h-full [&_[data-slot=scroll-area-viewport]]:overscroll-contain">
                  {filteredCountries.map((item) =>
                    item.value ? (
                      <ComboboxItem
                        key={item.value}
                        value={item.value}
                        className="flex items-center gap-2"
                      >
                        <FlagComponent country={item.value} countryName={item.label} />
                        <span className="flex-1 text-sm">{item.label}</span>
                        <span className="text-foreground/50 text-sm">
                          {`+${BasePhoneInput.getCountryCallingCode(item.value)}`}
                        </span>
                      </ComboboxItem>
                    ) : null,
                  )}
                </ScrollArea>
              </div>
            </div>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

function FlagComponent({ country, countryName }: BasePhoneInput.FlagProps) {
  const Flag = flags[country];

  return (
    <span className="flex h-4 w-4 items-center justify-center [&_svg:not([class*='size-'])]:size-full! [&_svg:not([class*='size-'])]:rounded-[5px]">
      {Flag ? (
        <Flag title={countryName} />
      ) : (
        <GlobeIcon aria-hidden="true" className="size-4 opacity-60" />
      )}
    </span>
  );
}

export { PhoneInput };
