// Verify that a failed custom module still closes its owned browser normally.
export default async function () {
  throw new Error('HTML_QA_CONTROLLED_CHECK_MODULE_FAILURE');
}
