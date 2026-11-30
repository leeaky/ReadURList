from readurlist.ingest.extract import find_urls


def test_find_urls_extracts_several_in_one_message():
    text = "https://example.com/a and https://example.org/b"
    assert find_urls(text) == ["https://example.com/a", "https://example.org/b"]


def test_find_urls_drops_punctuation_after_a_link():
    text = "(see http://www.nature.com/articles/s41562-017-0064) and https://example.com/a, then https://example.org/b."
    assert find_urls(text) == [
        "http://www.nature.com/articles/s41562-017-0064",
        "https://example.com/a",
        "https://example.org/b",
    ]


def test_find_urls_keeps_a_bracket_that_belongs_to_the_link():
    text = "https://en.wikipedia.org/wiki/Mercury_(planet)"
    assert find_urls(text) == ["https://en.wikipedia.org/wiki/Mercury_(planet)"]
