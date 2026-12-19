import { usePageMeta } from "@/hooks/usePageMeta";
import { PlainDocPage } from "@/components/site/docs-shell";
import { DocCode } from "@/components/site/DocCode";
import { GITHUB_ISSUES } from "@/lib/install-snippets";

const CONTENTS = [
  { id: "summary", label: "In short" },
  { id: "data", label: "Data: CC0 1.0" },
  { id: "software", label: "Software: MIT" },
  { id: "cite", label: "How to cite" },
  { id: "questions", label: "Questions" },
];

const DataLicense = () => {
  usePageMeta({ title: "Data and software license", description: "atlas data is CC0; the singlet.bio site code and the singlet client are MIT licensed.", path: "/data-license" });
  return (
    <PlainDocPage
      title="License"
      contents={CONTENTS}
      lede={
        <p>
          singlet.bio is open. The data is dedicated to the public domain under CC0 1.0, and the code, this website and the{" "}
          <code>singlet</code> software, is released under the MIT License.
        </p>
      }
    >
      <section id="summary" className="dx-sec">
        <h2>In short</h2>
        <table className="keep">
          <thead>
            <tr>
              <th>What</th>
              <th>License</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Atlas data</td>
              <td>CC0 1.0 (public domain dedication)</td>
            </tr>
            <tr>
              <td>
                <code>singlet</code> software (Python, R and C++)
              </td>
              <td>MIT License</td>
            </tr>
            <tr>
              <td>singlet.bio website, catalog API and MCP server</td>
              <td>MIT License</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section id="data" className="dx-sec">
        <h2>Data: CC0 1.0</h2>
        <p>
          All atlas data published by singlet.bio, meaning the processed count matrices, QC metrics, metadata, cell labels and the
          downloadable study files, is released under the{" "}
          <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener noreferrer">
            Creative Commons CC0 1.0 Universal
          </a>{" "}
          public domain dedication. To the extent possible under law, we waive all copyright and related rights in this data.
        </p>
        <ul>
          <li>
            <strong>Any use.</strong> Copy, modify and redistribute the data for any purpose, including commercial use.
          </li>
          <li>
            <strong>Please cite.</strong> CC0 sets no conditions, and citing the original GEO study credits the people who made the
            data. How to cite is below.
          </li>
          <li>
            <strong>Source data.</strong> Atlas data is derived from publicly deposited records on{" "}
            <a href="https://www.ncbi.nlm.nih.gov/geo/" target="_blank" rel="noopener noreferrer">
              GEO
            </a>{" "}
            and{" "}
            <a href="https://www.ebi.ac.uk/ena" target="_blank" rel="noopener noreferrer">
              ENA/SRA
            </a>
            . Most single-cell data in these archives is unrestricted; where an original deposit carries its own terms, those terms
            remain with the depositor.
          </li>
          <li>
            <strong>Access.</strong> Files are served publicly from data.singlet.bio at no cost. Downloading needs no account or API
            key up to a free monthly amount, and a free account raises it.
          </li>
        </ul>
      </section>

      <section id="software" className="dx-sec">
        <h2>Software: MIT</h2>
        <p>
          The <code>singlet</code> package, the Python, R and C++ tooling used to read, write and work with the atlas, and the code
          of this website, catalog API and MCP server (
          <a href="https://github.com/zdebruine/singlet-website" target="_blank" rel="noopener noreferrer">
            singlet-website
          </a>
          ) are released under the{" "}
          <a href="https://opensource.org/license/mit" target="_blank" rel="noopener noreferrer">
            MIT License
          </a>
          .
        </p>
        <ul>
          <li>Use, copy, modify, merge, publish, distribute and sublicense the software, including in commercial products.</li>
          <li>The only condition is that the MIT copyright notice and permission notice be retained in copies of the software.</li>
          <li>The software is provided "as is", without warranty of any kind.</li>
        </ul>
      </section>

      <section id="cite" className="dx-sec">
        <h2>How to cite</h2>
        <p>
          If you use the data in a publication, please cite the original GEO studies, by their papers or their GEO accession numbers.
          Their authors made the data. Please also cite singlet.bio, with the year you accessed it:
        </p>
        <DocCode
          label="Citation"
          wrap
          code={`DeBruine, Z. J. singlet.bio: public single-cell RNA-seq studies, reprocessed from raw reads. https://singlet.bio (${new Date().getFullYear()}).`}
        />
      </section>

      <section id="questions" className="dx-sec">
        <h2>Questions</h2>
        <p>
          We are glad to clarify how the data and software are licensed. Ask on{" "}
          <a href={GITHUB_ISSUES} target="_blank" rel="noopener noreferrer">
            GitHub Issues
          </a>
          .
        </p>
      </section>
    </PlainDocPage>
  );
};

export default DataLicense;
