// This module runs in a dedicated web worker. The host copies UTF-8 into
// the reserved buffer, then reads the result before the next reservation.
use oxc_allocator::Allocator;
use oxc_formatter::{JsFormatOptions, Source, SourceType};
use oxc_formatter_core::{IndentWidth, LineWidth};
use oxc_formatter_css::{CssFormatOptions, CssVariant};
use oxc_formatter_htmlish::HtmlishFormatOptions;
use oxc_formatter_json::{JsonFormatOptions, JsonVariant};
use oxc_formatter_markdown::MarkdownFormatOptions;
use oxc_formatter_yaml::YamlFormatOptions;
use std::cell::RefCell;

thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn reserve(size: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|bytes| {
        bytes.resize(size, 0);
        bytes.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u8 {
    BUFFER.with_borrow(|bytes| bytes.as_ptr())
}

// Negative lengths denote a parse or print error. Empty output is valid.
#[unsafe(no_mangle)]
pub extern "C" fn format(tab_width: u8) -> i32 {
    BUFFER.with_borrow_mut(|bytes| {
        let Some(code) = std::str::from_utf8(bytes)
            .ok()
            .and_then(|input| input.split_once('\0'))
            .and_then(|(language, source)| print(language, source, tab_width))
        else {
            return -1;
        };
        *bytes = code.into_bytes();
        bytes.len() as i32
    })
}

fn print(language: &str, text: &str, width: u8) -> Option<String> {
    let allocator = Allocator::default();
    let indent_width = IndentWidth::try_from(width).ok()?;
    let line_width = LineWidth::try_from(100u16).ok()?;
    macro_rules! options {
        ($kind:ident $(, $opt:ident: $value:expr)*) => {
            $kind { indent_width, line_width, $($opt: $value,)* ..Default::default() }
        };
    }
    macro_rules! render {
        ($result:expr) => {
            $result.ok()?.print().ok()?.into_code()
        };
    }
    Some(match language {
        "markdown" => render!(oxc_formatter_markdown::format(
            &allocator,
            text,
            options!(MarkdownFormatOptions)
        )),
        "html" => render!(oxc_formatter_htmlish::format(
            &allocator,
            text,
            options!(HtmlishFormatOptions)
        )),
        "yaml" => render!(oxc_formatter_yaml::format(
            &allocator,
            text,
            options!(YamlFormatOptions)
        )),
        "json" | "jsonc" | "json5" => {
            let variant = match language {
                "json5" => JsonVariant::Json5,
                "jsonc" => JsonVariant::Jsonc,
                _ => JsonVariant::Json,
            };
            render!(oxc_formatter_json::format(
                &allocator,
                text,
                options!(JsonFormatOptions, variant: variant)
            ))
        }
        "css" | "scss" | "less" => {
            let variant = match language {
                "less" => CssVariant::Less,
                "scss" => CssVariant::Scss,
                _ => CssVariant::Css,
            };
            render!(oxc_formatter_css::format(
                &allocator,
                text,
                options!(CssFormatOptions, variant: variant)
            ))
        }
        _ => {
            let source_type = SourceType::from_extension(language).ok()?;
            let source = Source::from_str(text, source_type, &allocator);
            render!(oxc_formatter::format(source, options!(JsFormatOptions)).result)
        }
    })
}
