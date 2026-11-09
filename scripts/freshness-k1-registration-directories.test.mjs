// Exact immutable registration parent closure, conditional TEST mechanics only.
import{expect,it}from"vitest";
import{assertK1TestRegistrationDirectoryClosure as verify}from"./freshness-k1-signing-files.mjs";
function fixture(){const stateRoot="/tmp/registration-TEST",releaseRoot=stateRoot+"/record-control/releases/"+"a".repeat(64);
  return{stateRoot,releaseRoot,registrationReceipt:releaseRoot+"/registrations/"+"b".repeat(64)+"/"+"c".repeat(64)+".json",
    beforeDirectories:[stateRoot,stateRoot+"/record-control",stateRoot+"/record-control/releases"],
    addedDirectories:[releaseRoot,releaseRoot+"/registrations",releaseRoot+"/registrations/"+"b".repeat(64)]};}
it("C188 accepts only exact missing ancestors of the fixed17 native registration files",()=>{
  expect(verify(fixture())).toEqual({directoryClosureExact:true,inputProvenanceQualified:false,ownerContinuationAllowed:false,executionAuthority:false,counted:false});
});
it.each(["extra-empty","missing","duplicate","escape","wrong-receipt","noncanonical","fake-existing","root-missing"])("C188 refuses %s registration directory adoption",fault=>{
  const f=fixture();
  if(fault==="extra-empty")f.addedDirectories.push(f.stateRoot+"/extra-empty");
  if(fault==="missing")f.addedDirectories.pop();
  if(fault==="duplicate")f.addedDirectories.push(f.addedDirectories[0]);
  if(fault==="escape")f.addedDirectories.push("/tmp/elsewhere");
  if(fault==="wrong-receipt")f.registrationReceipt=f.releaseRoot+"/unrelated/receipt.json";
  if(fault==="noncanonical")f.registrationReceipt=f.releaseRoot+"/registrations/../unrelated/"+"c".repeat(64)+".json";
  if(fault==="fake-existing")f.beforeDirectories.push(f.releaseRoot);
  if(fault==="root-missing")f.beforeDirectories.shift();
  expect(()=>verify(f)).toThrow();
});
