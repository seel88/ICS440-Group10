// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

contract CredentialRegistry {
    string public constant instCode = "2f001eab";
    string public institutionName;
    address public immutable registrar;

    struct Credential {
        bytes32 credentialHash;
        address holder;
        uint256 issuedAt;
        uint256 revokedAt;
    }

    mapping(string => Credential) private records;
    event InstitutionRegistered(address indexed registrar, string name, string code);
    event CredentialIssued(string id, bytes32 credentialHash, address indexed holder, string code);
    event CredentialRevoked(string id, string code);

    constructor(string memory name) {
        require(keccak256(bytes(name)) == keccak256(bytes("KFUPM-2f001eab")), "Wrong institution");
        institutionName = name;
        registrar = msg.sender;
        emit InstitutionRegistered(msg.sender, name, instCode);
    }

    modifier onlyRegistrar() {
        require(msg.sender == registrar, "Registrar only");
        _;
    }

    function issueCredential(string calldata id, bytes32 credentialHash, address holder)
        external onlyRegistrar
    {
        require(bytes(id).length != 0 && credentialHash != bytes32(0) && holder != address(0), "Invalid input");
        require(records[id].holder == address(0), "ID already used");
        records[id] = Credential(credentialHash, holder, block.timestamp, 0);
        emit CredentialIssued(id, credentialHash, holder, instCode);
    }

    function revokeCredential(string calldata id) external onlyRegistrar {
        Credential storage record = records[id];
        require(record.holder != address(0), "Unknown ID");
        require(record.revokedAt == 0, "Already revoked");
        record.revokedAt = block.timestamp;
        emit CredentialRevoked(id, instCode);
    }

    function verifyCredential(string calldata id, bytes32 presentedHash)
        external view returns (bool exists, bool active, bool hashMatches)
    {
        Credential storage record = records[id];
        exists = record.holder != address(0);
        active = exists && record.revokedAt == 0;
        hashMatches = exists && record.credentialHash == presentedHash;
    }

    function getCredentialDetails(string calldata id)
        external view returns (address issuer, Credential memory record)
    {
        record = records[id];
        require(record.holder != address(0), "Unknown ID");
        return (registrar, record);
    }
}
