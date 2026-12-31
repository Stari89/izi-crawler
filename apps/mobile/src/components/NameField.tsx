import { TextField, type TextFieldProps } from '@/components/ui/text-field';

// The field for the person's own name, the same wherever it is asked.
export function NameField(props: Omit<TextFieldProps, 'label' | 'placeholder'>) {
  return (
    <TextField
      label="Your name"
      placeholder="Name the crew will see"
      autoCapitalize="words"
      autoCorrect={false}
      autoComplete="name"
      returnKeyType="done"
      {...props}
    />
  );
}

// Said under the field when what was typed cannot be a name.
export const NAME_RULE = 'A name has 1 to 40 characters.';
