package com.guimar.tv;

import android.net.Uri;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.media3.common.ParserException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import androidx.media3.extractor.text.SubtitleParser;

import java.util.List;
import java.util.Map;

/**
 * Los formatos de siempre, pero sin rechazar los MKV con subtítulos comprimidos (zlib), muy habituales en copias de BluRay.
 * Media3 no abre esos archivos, aunque sus lectores de subtítulos en imagen (PGS y VobSub) ya saben descomprimirlos.
 */
@OptIn(markerClass = UnstableApi.class)
final class Extractors implements ExtractorsFactory {
    private static final int CONTENT_COMPRESSION = 0x4254, ZLIB = 0;
    private final DefaultExtractorsFactory base = new DefaultExtractorsFactory();
    private SubtitleParser.Factory subtitles = new DefaultSubtitleParserFactory();

    @NonNull
    @Override
    public ExtractorsFactory setSubtitleParserFactory(@NonNull SubtitleParser.Factory f) {
        subtitles = f;
        base.setSubtitleParserFactory(f);
        return this;
    }

    @NonNull
    @Override
    public Extractor[] createExtractors() { return swap(base.createExtractors()); }

    @NonNull
    @Override
    public Extractor[] createExtractors(@NonNull Uri uri, @NonNull Map<String, List<String>> headers) { return swap(base.createExtractors(uri, headers)); }

    private Extractor[] swap(Extractor[] all) {
        for (int i = 0; i < all.length; i++) if (all[i] instanceof MatroskaExtractor) all[i] = new Mkv(subtitles);
        return all;
    }

    private static final class Mkv extends MatroskaExtractor {
        Mkv(SubtitleParser.Factory f) { super(f); }

        @Override
        protected void integerElement(int id, long value) throws ParserException {
            if (id == CONTENT_COMPRESSION && value == ZLIB) return;
            super.integerElement(id, value);
        }
    }
}
